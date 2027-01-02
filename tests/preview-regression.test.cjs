const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../preview/Cloud-Touch.user.js'), 'utf8');
const names = ['wow','cyberpunk','cyberdrive','wowretail'];
const keys = names.map(p => p === 'wow' ? 'wow-touch-settings-v7' : 'cloud-touch-settings-v110-'+p);
const plain = x => JSON.parse(JSON.stringify(x));
function boot(selected='wow',saved={},script=source) {
  let now=1000, next=0;
  const timers=new Map(), listeners=new Map();
  const storage=new Map([['cloud-touch-profile-v110',selected],...keys.map((k,i)=>[k,JSON.stringify({opacity:.25+i*.1,positions:{move:[10+i,75]},cpGameTune153:true,cpLarge154:true,...(names[i]===selected?saved:{})})])]);
  class Navigator { getGamepads(){return [];} }
  const window={addEventListener(type,fn){if(!listeners.has(type))listeners.set(type,[]);listeners.get(type).push(fn);}};
  window.dispatchEvent=()=>true;window.top=window;window.navigator=new Navigator();
  const mouseEvents=[];class MockMouseEvent{constructor(type,init){Object.assign(this,init,{type,isTrusted:false});}composedPath(){return [];}preventDefault(){this.defaultPrevented=true;}stopImmediatePropagation(){this.stopped=true;}}
  window.MouseEvent=MockMouseEvent;window.PointerEvent=MockMouseEvent;
  const target={isConnected:true,closest:()=>null,dispatchEvent(e){for(const fn of listeners.get(e.type)||[]){fn(e);if(e.stopped)break;}if(!e.stopped)mouseEvents.push(e);return !e.defaultPrevented;}};
  function mockElement(){const attrs=new Map(),classes=new Set();const events={};return {events,children:[],remove(){},dataset:{},style:{setProperty(k,v){this[k]=String(v);}},classList:{add:k=>classes.add(k),remove:k=>classes.delete(k),contains:k=>classes.has(k),toggle(k,v){if(v)classes.add(k);else classes.delete(k);}},setAttribute:(k,v)=>attrs.set(k,v),getAttribute:k=>attrs.get(k),append(...items){for(const item of items){if(typeof item==='object')item.parentElement=this;this.children.push(item);}},
    insertBefore(item){this.append(item)},replaceChildren(...items){this.children=[];this.append(...items)},
     querySelector(){return null},attachShadow(){return this.shadowRoot=mockElement()},addEventListener(k,f){(events[k]??=[]).push(f)},removeEventListener(){},setPointerCapture(){},getBoundingClientRect:()=>({left:350,top:170,right:410,bottom:250,width:60,height:80})};}
  const document={body:null,hidden:false,querySelectorAll:()=>[],addEventListener(){},elementFromPoint:()=>target,createElement:mockElement,createTextNode:textContent=>({textContent})};
  const context={getComputedStyle:()=>({display:"block",visibility:"visible"}),Event,window,document,Navigator,ArrayBuffer,navigator:window.navigator,localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)},performance:{now:()=>now},innerWidth:500,innerHeight:300,setInterval(){return ++next;},clearInterval(){},setTimeout(fn,ms){timers.set(++next,{fn,at:now+ms});return next;},clearTimeout:id=>timers.delete(id),Element:class {}};
  const anchor='  if(document.body)mount();';
  assert.ok(source.includes(anchor),'test hook location changed');
  const hook="globalThis.api={mount,gameSurface,document,playingGame,canvasPlayer,floatGame,canReplay,actionBox,slotKey,slotLabel,activeSlots,createActionEditor,guideTest(host,fn){hud={style:{setProperty(){}},getBoundingClientRect:()=>({width:874,height:402})};panel={hidden:false};return createForeverGuide(host,fn);},setToolbarExpanded,wowHoldBridge,nativeSurfaceMode,displayPosition:typeof displayPosition==='function'?displayPosition:null,controlOverlaps:typeof controlOverlaps==='function'?controlOverlaps:null,setIndividualPosition:typeof setIndividualPosition==='function'?setIndividualPosition:null,cameraAxis,resetIndividualLayout:typeof resetIndividualLayout==='function'?resetIndividualLayout:null,setIndividualScale:typeof setIndividualScale==='function'?setIndividualScale:null,applyCompanionLayout,controlScale,isWoW,isWowProfile,retailDefaults,wowHoldEligible,witcherVector,wtStopDelay,swipeThreshold,stampRightPacket,makeRightClickPair,createWowHoldBridge,identifyInputFrame,installRtcProbe,rtcProbe,setWowUiMode,wowNativeUi,screenActive,canControl,fixedProfile,profiles,configs,profileStore,loadProfile,read,btn,reset,driveSteering,driveControlSize,fitCyberPair,cyberVector,claimThreshold,combinedPedalBox,setExtras(on){extras=on;},combinedPressure,pedalOrigin,latestChangedTouch,latestPointerSample,radialVector,applyGameSteering,restoreGameSteering,activeConfig,cyberStopDelay,setContext(mode){reset();contextMode=mode;config=activeConfig();},setMenu(mode){reset();menuMode=!!mode;menuNavMode=mode||'dialogue';config=activeConfig();},fakeButton(id){if(!hud)hud={append(){},style:{setProperty(){}},getBoundingClientRect:()=>({width:800,height:370})};else if(!hud.append)hud.append=()=>{};makeControl(activeConfig().find(c=>c[0]===id)||configs[profile].find(c=>c[0]===id));return nodes.get(id);},get profile(){return profile;},get settings(){return settings;},get cameraClaimed(){return !!screenGesture?.claimed;},activate(){enabled=true;visible=true;panel={hidden:true};root={classList:{add(){},remove(){}}};hitBounds={left:0,top:0,right:500,bottom:300,width:500,height:300};hitAt=Infinity;},suspend(){document.hidden=true;},resume(){document.hidden=false;},setMode(mode){settings.axisMode=mode;},setAxis(x){axes[0]=x;},setVisible(on){visible=on;},setEditing(on){edit=on;}, fakeStick(){hud={getBoundingClientRect:()=>({left:0,top:0,right:500,bottom:300,width:500,height:300})};const e={style:{left:'55px',top:'237px'},getBoundingClientRect:()=>({left:13,top:195,right:97,bottom:279,width:84,height:84}),addEventListener(){},contains:x=>x===e};const knob={style:{}};e.knob=knob;nodes.set('move',e);bindStick(e,'move',knob);return e;}};\n";
  vm.runInNewContext(script.replace(anchor,(script===wowEdition?'globalThis.api={mount,document,settings,precisionVector,wowRightBridge,wowRightEligible,createWowRightBridge,identifyInputFrame,read,screenActive,reset,activeConfig,escapePress,armUse,analysis,createGameplayAnalysis};':hook)+anchor),context);
  function advance(ms){now+=ms;for(const [id,t] of [...timers])if(t.at<=now){timers.delete(id);t.fn();}}
  function touch(type,x=100,y=100,id=1,target=null,trusted=false){const t={identifier:id,clientX:x,clientY:y,target};const e={type,isTrusted:trusted,timeStamp:now,changedTouches:[t],touches:type==='touchend'||type==='touchcancel'?[]:[t],cancelable:true,composedPath:()=>target?[target]:[],stopPropagation(){},preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;}};for(const fn of listeners.get(type)||[]){fn(e);if(e.stopped)break;}return e;}
  function pointer(type,x,y,id,target){const e={type,pointerId:id,pointerType:'touch',clientX:x,clientY:y,timeStamp:now,cancelable:true,composedPath:()=>[target],preventDefault(){this.prevented=true;},stopPropagation(){},stopImmediatePropagation(){this.stopped=true;}};for(const fn of listeners.get(type)||[]){fn(e);if(e.stopped)break;}return e;}
  function touchBatch(type,changedTouches,touches,target){const e={type,changedTouches,touches,target,isTrusted:true,timeStamp:now,cancelable:true,composedPath:()=>target?[target]:[],preventDefault(){this.prevented=true;},stopPropagation(){},stopImmediatePropagation(){this.stopped=true;}};for(const fn of listeners.get(type)||[]){fn(e);if(e.stopped)break;}return e;}
  return {api:context.api,window,advance,touch,touchBatch,pointer,mouseEvents,target,document,storage,setViewport:(width,height)=>{context.innerWidth=width;context.innerHeight=height;},emit:(type,event={})=>{for(const fn of listeners.get(type)||[])fn({type,...event});}};
}
test('script title matches version and no diagnostic collection remains',()=>{
 new vm.Script(source);assert.ok(source.includes('Touch controls · v'+source.match(/@version\s+([\d.]+)/)[1]));
 assert.doesNotMatch(source,/startRecording|recordPoll|cloud-touch-diagnostics|routeLog|function setDrag\(/);
});
for(const [i,p] of names.entries())test('profile and independent saved settings: '+p,()=>{const {api}=boot(p);assert.deepEqual(plain(api.profiles),names);assert.equal(api.profile,p);assert.equal(api.profileStore(p),keys[i]);assert.equal(api.settings.opacity,.25+i*.1);if(p==='cyberdrive')assert.equal(api.settings.positions.move,undefined);else assert.deepEqual(plain(api.settings.positions.move),[10+i,75]);const controls=api.configs[p];assert.ok(controls.length>=4);assert.ok(controls.some(c=>c[0]==='move'));assert.equal(new Set(controls.map(c=>c[0])).size,controls.length);});
test('reset releases controller buttons and axes',()=>{const {api}=boot();api.activate();api.btn(0,1);api.setAxis(.8);api.reset();const pad=api.read().find(Boolean);assert.deepEqual(plain(pad.axes),[0,0,0,0]);assert.ok(pad.buttons.every(b=>!b.pressed&&b.value===0));});
function hold(touch,advance,ms=550){touch('touchstart');advance(ms);return touch('touchend');}
test('WoW short single and double taps remain native with no right click or Interact',()=>{const {api,advance,touch,mouseEvents}=boot();api.activate();for(let i=0;i<2;i++){assert.ok(!hold(touch,advance,60).prevented);advance(80);}assert.equal(mouseEvents.length,0);assert.equal(api.read().find(Boolean).buttons[2].pressed,false);});
test('WoW stationary hold passes native start and release with no fabricated input',()=>{for(const ui of [false,true]){const {api,advance,touch,mouseEvents}=boot();api.activate();if(ui)api.setWowUiMode(true);const start=touch('touchstart');assert.ok(!start.prevented&&!start.stopped);advance(1200);const end=touch('touchend');assert.ok(!end.prevented&&!end.stopped);advance(300);assert.equal(mouseEvents.length,0);assert.ok(api.read().find(Boolean).buttons.every(b=>b.value===0));}});
test('WoW hold rejects missing, detached and interactive targets',()=>{for(const kind of ['missing','detached','interactive']){const {api,advance,touch,target,document,mouseEvents}=boot();api.activate();touch('touchstart');if(kind==='missing')document.elementFromPoint=()=>null;if(kind==='detached')target.isConnected=false;if(kind==='interactive')target.closest=()=>target;advance(550);assert.ok(!touch('touchend').prevented);assert.equal(mouseEvents.length,0,kind);}});
test('Other profiles never emit WoW right mouse hold',()=>{for(const p of names.filter(p=>p!=='wow'&&p!=='wowretail')){const {api,advance,touch,mouseEvents}=boot(p);api.activate();hold(touch,advance);advance(100);assert.equal(mouseEvents.length,0,p);}});
test('Reset during native hold produces no synthesized input',()=>{const {api,advance,touch,mouseEvents}=boot();api.activate();touch('touchstart');advance(550);api.reset();assert.ok(!touch('touchend').prevented);advance(300);assert.equal(mouseEvents.length,0);assert.ok(api.read().find(Boolean).buttons.every(b=>b.value===0));});
test('Native long press followed by another tap remains native',()=>{const {api,advance,touch,mouseEvents}=boot();api.activate();hold(touch,advance);touch('touchstart',150);advance(50);assert.ok(!touch('touchend',150).prevented);advance(300);assert.equal(mouseEvents.length,0);});
test('driving steering is neutral at center and symmetric at full lock',()=>{const {api}=boot('cyberdrive');const steer=x=>api.driveSteering(x,0,.035,1.65,0,true).output;assert.equal(steer(0),0);assert.equal(steer(.02),0);assert.equal(steer(1),1);assert.equal(steer(-1),-1);assert.ok(steer(.3)>0&&steer(.3)<steer(.7));});

for(const mode of ['snapshot','live','fresh'])test('suspended controller reports neutral: '+mode,()=>{const {api}=boot();api.activate();api.setMode(mode);api.btn(5,1);api.setAxis(.8);const before=api.read().find(Boolean);assert.equal(before.axes[0],.8);assert.equal(before.buttons[5].pressed,true);api.suspend();const suspended=api.read().find(Boolean);assert.equal(suspended.connected,true);assert.deepEqual(plain(suspended.axes),[0,0,0,0]);assert.ok(suspended.buttons.every(b=>!b.pressed&&!b.touched&&b.value===0));api.reset();api.resume();const after=api.read().find(Boolean);assert.deepEqual(plain(after.axes),[0,0,0,0]);assert.ok(after.buttons.every(b=>!b.pressed&&b.value===0));});
test('WoW hold cancellation, reset and suspension never emit right mouse',()=>{for(const kind of ['cancel','reset','suspend']){const {api,advance,touch,mouseEvents}=boot();api.activate();touch('touchstart');advance(550);if(kind==='reset')api.reset();if(kind==='suspend')api.suspend();touch(kind==='cancel'?'touchcancel':'touchend');assert.equal(mouseEvents.length,0,kind);}});


test('WoW swipe during hold never emits right mouse',()=>{const {api,advance,touch,mouseEvents}=boot('wow',{cameraMode:'screen',wowNativeLeftDrag190:true});api.activate();touch('touchstart');advance(300);touch('touchmove',150);assert.equal(api.cameraClaimed,true);advance(300);touch('touchend',150);assert.equal(api.cameraClaimed,false);assert.equal(mouseEvents.length,0);});

test('Cyberpunk precision defaults migrate while explicit custom values and positions survive',()=>{const {api}=boot('cyberpunk',{cpAimScale:.7,cpStop:45,cpDoubleTap:260});assert.equal(api.settings.cpAimScale,.45);assert.equal(api.settings.cpStop,30);assert.equal(api.settings.cpDoubleTap,320);const custom=boot('cyberpunk',{cpAimScale:.55,cpStop:35,cpDoubleTap:300}).api.settings;assert.equal(custom.cpAimScale,.55);assert.equal(custom.cpStop,35);assert.equal(custom.cpDoubleTap,300);const drive=boot('cyberdrive',{cpSteerTravel:.65,cpSteering:1.65}).api.settings;assert.equal(drive.cpSteerTravel,1.60);assert.equal(drive.cpSteering,2.40);assert.equal(drive.positions.move,undefined);});
test('Combat camera fine corrections while ADS and hipfire preserve fast turns and direction',()=>{const {api}=boot('cyberpunk');api.activate();api.settings.swipeGain=4;const mag=(dx,dy=0)=>Math.hypot(...api.cyberVector(dx,dy,16));const hip=mag(1.6);api.btn(6,1);assert.ok(mag(1.6)<hip*.6);assert.ok(mag(1.6)>.05);assert.equal(api.claimThreshold(3,16),2);assert.ok(mag(40)>.9);assert.ok(api.cyberVector(-1.6,0,16)[0]<0);api.btn(6,0);api.btn(7,1);assert.ok(mag(1.6)<hip);api.reset();assert.equal(api.read().find(Boolean).buttons[7].pressed,false);});
test('Longer steering travel and progressive curve reduce same-distance input without losing full lock',()=>{const {api}=boot('cyberdrive');const old=api.driveSteering(40/(88*.65),0,.035,1.65,0,true).output;const improved=api.driveSteering(40/(88*api.settings.cpSteerTravel),0,.035,api.settings.cpSteering,0,true).output;assert.ok(improved<old*.6);assert.equal(api.driveSteering(1,0,.035,2.15,0,true).output,1);assert.equal(api.driveSteering(-1,0,.035,2.15,0,true).output,-1);assert.equal(api.driveSteering(0,.8,.035,2.15,0,true).output,0);});

test('Cyberpunk double-tap recognizes small thumb drift even when camera claimed the first tap',()=>{
  const {api,advance,touch}=boot('cyberpunk');
  api.activate();api.setAxis(.55);
  const pad=()=>api.read().find(Boolean);
  touch('touchstart',370,140,1);
  advance(40);touch('touchmove',374,142,1);
  assert.equal(api.cameraClaimed,true);
  assert.notEqual(pad().axes[2],0);
  advance(145);touch('touchend',374,142,1);
  assert.equal(pad().buttons[7].pressed,false);
  advance(90);touch('touchstart',375,140,2);
  assert.equal(pad().buttons[7].pressed,true);
  assert.equal(pad().axes[0],.55);
  advance(20);touch('touchend',375,140,2);
  advance(89);assert.equal(pad().buttons[7].pressed,true);
  advance(1);assert.equal(pad().buttons[7].pressed,false);
});

test('Cyberpunk normal aim swipes, loops, long touches and canceled touches do not arm fire',()=>{
  for(const kind of ['swipe','loop','long','cancel','far','late']){
    const {api,advance,touch}=boot('cyberpunk');api.activate();
    touch('touchstart',370,140,1);advance(25);
    if(kind==='swipe')touch('touchmove',397,140,1);
    if(kind==='loop'){touch('touchmove',376,140,1);advance(15);touch('touchmove',370,140,1);}
    if(kind==='long')advance(200);
    touch(kind==='cancel'?'touchcancel':'touchend',kind==='swipe'?397:370,140,1);
    advance(kind==='late'?321:90);
    touch('touchstart',kind==='far'?490:370,140,2);
    assert.equal(api.read().find(Boolean).buttons[7].pressed,false,kind);
  }
});

test('Cyberpunk second tap can drag to aim while firing and cancel releases immediately',()=>{
  const {api,advance,touch}=boot('cyberpunk');api.activate();api.setAxis(.5);
  touch('touchstart',370,140,1);advance(30);touch('touchend',370,140,1);
  advance(100);touch('touchstart',370,140,2);advance(20);touch('touchmove',397,147,2);
  const pad=()=>api.read().find(Boolean);
  assert.equal(pad().axes[0],.5);
  assert.notEqual(pad().axes[2],0);
  assert.equal(pad().buttons[7].pressed,true);
  touch('touchcancel',397,147,2);
  assert.equal(pad().buttons[7].pressed,false);
  assert.equal(pad().axes[2],0);
});

test('Cyberpunk double-tap still honors a custom tap window',()=>{
  const {api,advance,touch}=boot('cyberpunk',{cpDoubleTap:225});api.activate();
  touch('touchstart',360,140,1);advance(25);touch('touchend',360,140,1);
  advance(226);touch('touchstart',360,140,2);
  assert.equal(api.read().find(Boolean).buttons[7].pressed,false);
});

test('on-foot floats and driving stays anchored while both support independent camera touch',()=>{
  for(const profile of ['cyberpunk','cyberdrive']){
    const {api,touch,advance}=boot(profile);api.activate();const e=api.fakeStick();
    const pad=()=>api.read().find(Boolean);
    touch('touchstart',155,195,1);
    assert.equal(e.style.left,profile==='cyberdrive'?'55px':'155px',profile);
    assert.equal(e.style.top,profile==='cyberdrive'?'237px':'195px',profile);
    touch('touchstart',352,125,2);
    advance(25);touch('touchmove',368,138,2);
    const look=pad().axes[2];assert.notEqual(look,0,profile);
    advance(3);touch('touchmove',176,195,1);
    assert.ok(pad().axes[0]>0,profile);assert.equal(pad().axes[2],look,profile);
    touch('touchcancel',176,195,1);
    assert.equal(pad().axes[0],0,profile);assert.equal(e.style.left,'55px',profile);
    touch('touchend',368,138,2);
    touch('touchstart',188,210,3);
    assert.equal(e.style.left,profile==='cyberdrive'?'55px':'188px',profile);
    api.reset();assert.equal(e.style.left,'55px',profile);
  }
});

test('direct touch on the driving wheel preserves its anchor',()=>{
  const {api,touch}=boot('cyberdrive');api.activate();
  const e=api.fakeStick();
  touch('touchstart',62,220,1,e);
  assert.equal(e.style.left,'55px');assert.equal(e.style.top,'237px');
  touch('touchend',62,220,1,e);
  assert.equal(e.style.left,'55px');assert.equal(e.style.top,'237px');
});

test('drive migration changes only the old precision pairing and leaves other profiles alone',()=>{
  const fixed=boot('cyberdrive',{cpPrecision135:true,cpSteerTravel:1.30,cpSteering:2.15,moveOrigin:'fixed'}).api.settings;
  assert.equal(fixed.moveOrigin,'floating');
  assert.equal(fixed.cpSteerTravel,1.60);assert.equal(fixed.cpSteering,2.40);
  const custom=boot('cyberdrive',{cpPrecision135:true,cpSteerTravel:1.30,cpSteering:2.25}).api.settings;
  assert.equal(custom.cpSteerTravel,1.30);assert.equal(custom.cpSteering,2.25);
  const once=boot('cyberdrive',{cpPrecision135:true,cpDrive140:true,cpSteerTravel:1.30,cpSteering:2.15}).api.settings;
  assert.equal(once.cpSteerTravel,1.30);assert.equal(once.cpSteering,2.15);
  assert.equal(boot('wow',{moveOrigin:'fixed'}).api.settings.moveOrigin,'fixed');
});

test('longer steering travel softens midrange with initial assist disabled while retaining full steering',()=>{
  const {api,touch}=boot('cyberdrive',{cpWheelResponse:0});api.activate();api.fakeStick();
  const pad=()=>api.read().find(Boolean);
  const prev=api.driveSteering(55/(84*1.30),0,.035,2.15,0,true).output;
  api.btn(7,1);
  touch('touchstart',155,195,1);
  touch('touchmove',210,195,1);
  assert.ok(pad().axes[0]>0&&pad().axes[0]<prev*.8);
  touch('touchmove',290,195,1);assert.equal(pad().axes[0],1);
  touch('touchmove',20,195,1);assert.equal(pad().axes[0],-1);
  touch('touchend',20,195,1);assert.equal(pad().axes[0],0);
  assert.equal(pad().buttons[7].pressed,true);
});

const oldBalanced={cpSteerTravel:1.05,cpSteering:1.85,cpSteerDead:.035,cpSteerComp:0,cpSteerAdaptive:true,size:1.4};

test('exact Balanced auto-updates, but custom center, Quick, Precision and on-foot tuning do not',()=>{
  const m=boot('cyberdrive',oldBalanced).api.settings;
  assert.equal(m.cpSteerTravel,1.50);
  assert.equal(m.cpSteering,2.10);
  assert.equal(m.cpSteerDead,.020);
  assert.equal(m.positions.move,undefined);
  for(const mix of [{cpSteerDead:.03},{cpSteerAdaptive:false},{cpSteerComp:.06},{cpDrive143:true},{cpSteerTravel:1.60,cpSteering:2.40},{cpPrecision135:true,cpSteerTravel:.65,cpSteering:1.65}]){
    const original={...oldBalanced,...mix};
    const updated=boot('cyberdrive',original).api.settings;
    for(const k of ['cpSteerTravel','cpSteering','cpSteerDead','cpSteerComp','cpSteerAdaptive'])assert.equal(updated[k],original[k],k);
  }
  assert.equal(boot('cyberpunk',oldBalanced).api.settings.cpSteerTravel,1.05);
});

test('Balanced with assist disabled retains legacy fine corrections and full lock with gas held',()=>{
  const {api,touch}=boot('cyberdrive',{...oldBalanced,cpWheelResponse:0});
  api.activate();api.fakeStick();api.btn(7,1);
  const pad=()=>api.read().find(Boolean);
  const old12=api.driveSteering(12/(75*1.05),0,.035,1.85,0,true).output;
  const old32=api.driveSteering(32/(75*1.05),0,.035,1.85,0,true).output;
  touch('touchstart',155,195,1);
  touch('touchmove',167,195,1);
  assert.ok(pad().axes[0]>.025&&pad().axes[0]<old12*.9);
  touch('touchmove',123,195,1);
  assert.ok(pad().axes[0]<-.1&&Math.abs(pad().axes[0])<old32*.85);
  touch('touchmove',280,195,1);assert.equal(pad().axes[0],1);
  touch('touchmove',30,195,1);assert.equal(pad().axes[0],-1);
  touch('touchend',30,195,1);assert.equal(pad().axes[0],0);
  assert.equal(pad().buttons[7].pressed,true);
});

test('Balanced keeps an edge-start drag from immediately hitting full lock',()=>{
  const {api,touch}=boot('cyberdrive',oldBalanced);
  api.activate();api.fakeStick();
  touch('touchstart',30,200,1);touch('touchmove',5,200,1);
  const axis=api.read().find(Boolean).axes[0];
  assert.ok(axis<-.08&&axis>-.25);
});

test('driving and on-foot retain the existing 43% floating capture region',()=>{
  for(const p of ['cyberdrive','cyberpunk']){
    const {api,touch}=boot(p);api.activate();const e=api.fakeStick();
    touch('touchstart',225,195,1);touch('touchmove',240,195,1);
    assert.equal(e.style.left,'55px','outside the capture region');
    touch('touchcancel',240,195,1);
    touch('touchstart',210,195,2);
    assert.equal(e.style.left,p==='cyberdrive'?'55px':'210px','inside the capture region');
    touch('touchmove',200,195,2);assert.ok(api.read().find(Boolean).axes[0]<0);
    touch('touchcancel',210,195,2);
  }
});
test('old Balanced now needs 20% more movement for full lock in either direction',()=>{
  const saved={...oldBalanced,cpDrive143:true,cpSteerTravel:1.25,cpSteering:2.10,cpSteerDead:.020};
  for(const sign of [-1,1]){
    const {api,touch}=boot('cyberdrive',saved);api.activate();api.fakeStick();
    assert.equal(api.settings.cpSteerTravel,1.50);
    const pad=()=>api.read().find(Boolean);
    touch('touchstart',175,195,1);
    touch('touchmove',175+sign*94,195,1);
    assert.ok(Math.abs(pad().axes[0])<.9);
    touch('touchmove',175+sign*113,195,1);
    assert.equal(pad().axes[0],sign);
    touch('touchend',175+sign*113,195,1);assert.equal(pad().axes[0],0);
  }
});

test('cleanup removes media recording, physical bridge and retired saved preference',()=>{
  assert.doesNotMatch(source,/MediaRecorder|Start gameplay clip|Save video ZIP|prefers-reduced-motion|physicalAction\(/);
  for(const p of names)assert.ok(!('cpPhysicalAction' in boot(p,{cpPhysicalAction:'shot'}).api.settings));
});

test('right-thumb and pedal placement updates only the requested controls and preserves other saved positions',()=>{
  const foot=boot('cyberpunk',{positions:{move:[10,77],cp_sprint:[12,70],cp_crouch:[22,86],cp_use:[92,61]}}).api;
  const f=Object.fromEntries(foot.configs.cyberpunk.map(a=>[a[0],a]));
  assert.deepEqual(plain(f.cp_sprint.slice(1,6)),[10,'Sprint / LS',62,90,34]);
  assert.deepEqual(plain(f.cp_crouch.slice(1,6)),[11,'Crouch / RS',72,90,39]);
  assert.ok(!f.cp_sprint[7]&&!f.cp_crouch[7]);
  assert.deepEqual(plain(foot.settings.positions),{move:[10,77],cp_use:[92,61]});
  assert.deepEqual(plain(boot('cyberpunk',{positions:{cp_sprint:[72,82]}}).api.settings.positions.cp_sprint),[72,82]);
  const drive=boot('cyberdrive',{cpDriveStickSize:1.4,positions:{cd_gas:[94,78],cd_brake:[80,82],cd_exit:[83,45]}}).api;
  const d=Object.fromEntries(drive.configs.cyberdrive.map(a=>[a[0],a]));
  assert.deepEqual(plain(d.cd_combined.slice(3,6)),[78,86,72]);
  assert.ok(!d.cd_gas&&!d.cd_brake);
  assert.equal(drive.settings.positions.cd_gas,undefined);
  assert.deepEqual(plain(drive.settings.positions.cd_brake),[80,82]);
  assert.equal(drive.settings.positions.cd_exit,undefined);
  assert.equal(drive.settings.cpDriveStickSize,2);
});

test('original Cyberpunk layout anchors remain non-overlapping in the standard camera mode',()=>{
  for(const p of ['cyberpunk','cyberdrive']){
    const {api}=boot(p,{positions:{}});
    api.setExtras(true);const rows=api.configs[p].filter(c=>!['look','cd_combined'].includes(c[0]));
    for(const [w,h] of [[956,415],[844,390],[667,375],[500,300]]){
      const g=c=>{const base=c[5]*api.settings.size;const nominal=(p==='cyberdrive'?api.driveControlSize(c[0],base,w,h):null)??Math.min(base,h*(c[0]==='move'?.25:.145));const d=api.fitCyberPair(c[0],nominal,[c[3],c[4]],{width:w,height:h});return [Math.min(w-d/2,Math.max(d/2,w*c[3]/100)),Math.min(h-d/2,Math.max(d/2,h*c[4]/100)),d];};
      for(const [i,c] of rows.entries()){
        const a=g(c);
        for(const d of rows.slice(i+1)){
          const b=g(d),gap=(a[2]+b[2])/2;
          assert.ok(Math.hypot(a[0]-b[0],a[1]-b[1])>=gap,w+' '+c[0]+' '+d[0]);
        }
      }
    }
  }
});

test('the visible driving stick is larger by default without changing steering travel',()=>{
  const getOutput=size=>{
    const {api,touch}=boot('cyberdrive',{...oldBalanced,cpDriveStickSize:size});
    api.activate();api.fakeStick();
    touch('touchstart',175,195,1);touch('touchmove',265,195,1);
    return api.read().find(Boolean).axes[0];
  };
  const api=boot('cyberdrive').api;
  const base=88*1.4,w=956,h=415;
  assert.equal(api.driveControlSize('move',base,w,h),h*.40);
  assert.equal(getOutput(1),getOutput(1.5));
  assert.ok(getOutput(1)<1);
});

test('Studio draft matches all requested anchors, respects scoped settings and applies only once',()=>{
  const expected={
    cyberdrive:{move:[14.34,75.9],cd_exit:[84.81,62.76],cd_horn:[93.59,14.77],cd_radio:[94.04,31.76],cd_view:[30.94,6],cd_menu:[69,6],cd_camera:[93.23,67.91]},
    cyberpunk:{cp_aim:[75.73,54.71],cp_scan:[77.44,6],cp_gadget:[92.37,21.89],cp_weapon:[92.24,39.42],cp_heal:[21.83,44.58],cp_menu:[69.77,6],cp_view:[32.4,6],cp_down:[16.35,56.08],cp_left:[9.94,45.21],cp_right:[14.49,32.49]}
  };
  for(const p of Object.keys(expected)){
    const {api}=boot(p,{size:1.2,positions:{cp_scan:[80,12],cd_radio:[20,30],cd_brake:[80,80],cp_sprint:[64,91]}});
    const rows=Object.fromEntries(api.configs[p].map(c=>[c[0],c]));
    for(const [id,pos] of Object.entries(expected[p])){
      assert.deepEqual(plain(rows[id].slice(3,5)),pos);
      assert.equal(api.settings.positions[id],undefined);
    }
    if(p==='cyberdrive'){
      assert.deepEqual(plain(api.settings.positions.cd_brake),[80,80]);
      assert.equal(api.settings.size,1);
      assert.equal(api.settings.cpDriveStickSize,2);
      assert.equal(api.settings.cpDrivePedalSize,undefined);
      assert.equal(api.settings.cpSteerReferenceSize,1.2);
    }else{
      assert.deepEqual(plain(api.settings.positions.cp_sprint),[64,91]);
      assert.equal(api.settings.size,1.2);
    }
  }
  const already=boot('cyberdrive',{cpStudio148:true,size:1.2,cpDriveStickSize:1.3,positions:{move:[20,78]}}).api.settings;
  assert.equal(already.size,1.2);
  assert.equal(already.cpDriveStickSize,1.3);
  assert.deepEqual(plain(already.positions.move),[20,78]);
});

test('wheel rotation, immediate reversal, neutral release and pedal independence',()=>{
  const {api,touch}=boot('cyberdrive',{cpStudio148:true,cpDrive140:true,cpSteerTravel:1.5,cpSteering:1.85,cpSteerDead:.02,cpSteerReferenceSize:1.4});
  api.activate();const e=api.fakeStick();const pad=()=>api.read().find(Boolean);
  assert.equal(api.settings.cpWheelFilter,false);
  api.btn(7,1);
  touch('touchstart',175,195,1);assert.equal(e.knob.style.transform,'rotate(0deg)');
  touch('touchmove',375,195,1);assert.equal(pad().axes[0],1);assert.equal(e.knob.style.transform,'rotate(120deg)');
  touch('touchmove',365,195,1);assert.ok(pad().axes[0]<1&&pad().axes[0]>0);
  touch('touchend',365,195,1);assert.equal(pad().axes[0],0);assert.equal(pad().axes[1],0);assert.equal(pad().buttons[7].pressed,true);
  assert.equal(e.knob.style.transform,'rotate(0deg)');assert.equal(e.knob.style.transition,'transform 120ms ease-out');
  touch('touchstart',175,195,2);touch('touchmove',120,195,2);assert.ok(pad().axes[0]<0);
  touch('touchcancel',120,195,2);assert.equal(pad().axes[0],0);assert.equal(e.knob.style.transition,'none');
  touch('touchstart',175,195,3);touch('touchmove',200,195,3);api.reset();assert.equal(pad().axes[0],0);assert.equal(e.knob.style.transform,'rotate(0deg)');
});

test('wheel maintains equal steering ratios near an edge',()=>{
  const get=(x,delta)=>{const {api,touch}=boot('cyberdrive',oldBalanced);api.activate();api.fakeStick();touch('touchstart',x,195,1);touch('touchmove',x+delta,195,1);return api.read().find(Boolean).axes[0];};
  assert.equal(get(30,-25),-get(30,25));assert.equal(get(30,25),get(175,25));
});

test('initial response assist is continuous, monotonic, symmetric and neutral at rest',()=>{
  const {api}=boot('cyberdrive');assert.equal(api.settings.cpWheelResponse,.10);
  for(const exponent of [1,1.85,2.5])for(const assist of [0,.10,.18]){
    const calc=x=>api.driveSteering(x,0,.02,exponent,0,false,assist).output;
    assert.equal(calc(0),0);assert.equal(calc(.02),0);assert.equal(calc(1),1);assert.equal(calc(-1),-1);
    let prev=0;for(let i=1;i<=1000;i++){const x=i/1000,y=calc(x);assert.ok(y>=prev);assert.ok(Math.abs(y-prev)<.01);if(y)assert.equal(calc(-x),-y);prev=y;}
  }
  const legacy=api.driveSteering(.10,0,.02,1.85,0,false,0).output;
  const improved=api.driveSteering(.10,0,.02,1.85,0,false,.10).output;
  assert.ok(improved>legacy*2);
});
test('initial assist increases actual first drag signal without altering wheel angle or full lock',()=>{
  const run=assist=>{const {api,touch}=boot('cyberdrive',{cpWheelResponse:assist,cpSteerTravel:1.5,cpSteering:1.85,cpSteerDead:.02});api.activate();const e=api.fakeStick();const pad=()=>api.read().find(Boolean);touch('touchstart',175,195,1);touch('touchmove',186,195,1);const out=pad().axes[0],angle=e.knob.style.transform;touch('touchmove',375,195,1);assert.equal(pad().axes[0],1);touch('touchend',375,195,1);assert.equal(pad().axes[0],0);return {out,angle};};
  const old=run(0),next=run(.10);assert.ok(next.out>old.out*2);assert.equal(old.angle,next.angle);
});

test('weapon mode exposes only Y and supports directional hold-drag-release',()=>{
  const {api,pointer}=boot('cyberpunk');api.activate();api.setContext('radial');
  assert.deepEqual(plain(api.activeConfig().map(c=>c[0])),['cp_weapon']);
  const weapon=api.fakeButton('cp_weapon'),pad=()=>api.read().find(Boolean);
  pointer('pointerdown',380,210,1,weapon);assert.equal(pad().buttons[3].pressed,true);
  pointer('pointermove',445,210,1,weapon);assert.equal(pad().axes[2],1);
  pointer('pointerup',445,210,1,weapon);assert.equal(pad().buttons[3].value,0);assert.equal(pad().axes[2],0);
  pointer('pointerdown',380,210,2,weapon);pointer('pointermove',380,145,2,weapon);assert.equal(pad().axes[3],-1);
  pointer('pointercancel',380,145,2,weapon);assert.deepEqual(plain(pad().axes),[0,0,0,0]);assert.equal(pad().buttons[3].value,0);
});
test('native interaction mode excludes firing gestures and overlay controls',()=>{
  const {api,touch,advance}=boot('cyberpunk');api.activate();api.setContext('loot');
  assert.equal(api.activeConfig().length,0);assert.equal(api.canControl(),false);
  touch('touchstart',360,140,1);advance(30);touch('touchend',360,140,1);advance(80);touch('touchstart',360,140,2);
  assert.equal(api.read().find(Boolean).buttons[7].value,0);
});
test('new camera settings reduce hip-fire gain and horizontal drift without affecting aim scale',()=>{
  const {api}=boot('cyberpunk');api.activate();api.settings.swipeGain=2;api.settings.cpHipGain=1;api.settings.cpHorizontalAssist=false;
  const old=api.cyberVector(12,3,16);api.settings.cpHipGain=.85;api.settings.cpHorizontalAssist=true;
  const refined=api.cyberVector(12,3,16);assert.ok(refined[0]<old[0]);assert.ok(Math.abs(refined[1]/refined[0])<Math.abs(old[1]/old[0]));
  api.btn(6,1);const aimed=api.cyberVector(12,0,16);api.settings.cpHipGain=.5;assert.deepEqual(plain(api.cyberVector(12,0,16)),plain(aimed));assert.equal(api.cyberStopDelay(),api.settings.cpStop);
  api.btn(6,0);assert.equal(api.cyberStopDelay(),25);
});
test('outer-turn boost preserves symmetric monotonic response and full travel',()=>{
  const {api}=boot('cyberdrive');
  for(const exp of [1,1.85,2.5]){const calc=x=>api.driveSteering(x,0,.02,exp,0,false,.10,.65).output;let prev=0;for(let i=1;i<=1000;i++){const y=calc(i/1000);assert.ok(y>=prev);if(y)assert.equal(calc(-i/1000),-y);prev=y;}assert.equal(calc(1),1);}
});

test('wheel return animation setting never delays the neutral axis',()=>{
  const {api,touch}=boot('cyberdrive',{cpWheelReturnMs:280});api.activate();const e=api.fakeStick();touch('touchstart',175,195,1);touch('touchmove',220,195,1);touch('touchend',220,195,1);assert.equal(api.read().find(Boolean).axes[0],0);assert.equal(e.knob.style.transition,'transform 280ms ease-out');
});

test('native mouse contexts do not alter saved gameplay positions',()=>{
  const {api}=boot('cyberpunk',{cpStudio148:true,positions:{move:[15,77],cp_weapon:[89,42]}});
  api.activate();const original=plain(api.settings.positions);api.setContext('loot');api.setMenu('dialogue');
  assert.equal(api.activeConfig().length,0);api.setMenu('inventory');assert.equal(api.activeConfig().length,0);api.setMenu(null);
  assert.equal(api.activeConfig().length,0);api.setContext('gameplay');assert.ok(api.activeConfig().some(c=>c[0]==='cp_use'));
  assert.deepEqual(plain(api.settings.positions),original);
});

test('combined pedal pressure is symmetric, centered, progressive and mutually exclusive',()=>{
 const {api}=boot('cyberdrive');const at=y=>api.combinedPressure(y,210,32,.08,1);
 assert.equal(at(210).gas,0);assert.equal(at(210).brake,0);assert.equal(at(208).gas,0);
 assert.equal(at(178).gas,1);assert.equal(at(178).brake,0);assert.equal(at(242).gas,0);assert.equal(at(242).brake,1);
 for(let d=0;d<=32;d++){const a=at(210-d),b=at(210+d);assert.equal(a.gas,b.brake);assert.equal(a.brake,0);assert.equal(b.gas,0);}
});
test('combined mode replaces both pedals without modifying saved positions or other profiles',()=>{
 const {api}=boot('cyberdrive',{cpCombinedPedal:false,cpAnalogPedals:true,cpStudio148:true,positions:{cd_gas:[93,85],cd_brake:[78,85]}});assert.equal(api.settings.cpCombinedPedal,undefined);assert.equal(api.settings.cpAnalogPedals,undefined);
 const ids=api.activeConfig().map(c=>c[0]);assert.ok(ids.includes('cd_combined'));assert.ok(!ids.includes('cd_gas'));assert.ok(!ids.includes('cd_brake'));assert.ok(ids.includes('move'));assert.deepEqual(plain(api.settings.positions.cd_gas),[93,85]);
 api.setMenu('dialogue');assert.ok(!api.activeConfig().some(c=>c[0]==='cd_combined'));api.setMenu(null);assert.ok(api.activeConfig().some(c=>c[0]==='cd_combined'));
 assert.ok(!boot('cyberpunk',{cpCombinedPedal:true}).api.activeConfig().some(c=>c[0]==='cd_combined'));
});
test('combined pedal supports steering simultaneously, crosses neutral and resets safely',()=>{
 const {api,touch,pointer}=boot('cyberdrive',{cpCombinedPedal:true});api.activate();api.fakeStick();const pedal=api.fakeButton('cd_combined'),pad=()=>api.read().find(Boolean);
 pointer('pointerdown',380,210,11,pedal);assert.equal(pad().buttons[7].value,0);assert.equal(pad().buttons[6].value,0);
 touch('touchstart',175,195,1);touch('touchmove',220,195,1);const steering=pad().axes[0];assert.ok(steering>0);
 pointer('pointermove',380,178,11,pedal);assert.equal(pad().buttons[7].value,1);assert.equal(pad().buttons[6].value,0);assert.equal(pad().axes[0],steering);
 pointer('pointermove',380,210,11,pedal);assert.equal(pad().buttons[7].value,0);assert.equal(pad().buttons[6].value,0);
 pointer('pointermove',380,242,11,pedal);assert.equal(pad().buttons[7].value,0);assert.equal(pad().buttons[6].value,1);assert.equal(pad().axes[0],steering);
 pointer('pointercancel',380,242,11,pedal);assert.equal(pad().buttons[6].value,0);assert.equal(pad().axes[0],steering);
 pointer('pointerdown',380,178,12,pedal);api.reset();assert.equal(pad().buttons[7].value,0);assert.equal(pad().buttons[6].value,0);assert.equal(pad().axes[0],0);
});

test('game calibration migrates driving once with an exact backup and no layout or pedal changes',()=>{
 const {api}=boot('cyberdrive',{cpGameTune153:false,cpStudio148:true,cpDrive143:true,cpDrive146:true,cpDrive140:true,cpPrecision135:true,cpSteerTravel:1.5,cpSteering:2.1,cpSteerDead:.03,cpWheelResponse:.14,cpWheelOuterBoost:.1,cpSteerComp:.03,cpWheelFilter:true,cpCombinedPedal:true,cpCombinedDead:.09,cpDriveStickSize:1.5,positions:{move:[14,76],cd_combined:[86,84]}});
 const s=api.settings;assert.equal(s.cpSteering,1.85);assert.equal(s.cpSteerTravel,1.5);assert.equal(s.cpSteerDead,.015);assert.equal(s.cpWheelResponse,.05);assert.equal(s.cpSteerComp,0);assert.equal(s.cpWheelOuterBoost,.20);assert.equal(s.cpWheelFilter,false);assert.equal(s.cpCombinedPedal,undefined);assert.ok(api.activeConfig().some(c=>c[0]==='cd_combined'));assert.equal(s.cpCombinedDead,.09);assert.equal(s.cpDriveStickSize,1.5);assert.deepEqual(plain(s.positions.move),[14,76]);
 assert.equal(s.cpGameTunePrevious.cpSteering,2.1);api.applyGameSteering(s);assert.equal(s.cpGameTunePrevious.cpWheelResponse,.14);
 assert.equal(api.restoreGameSteering(s),true);assert.equal(s.cpSteering,2.1);assert.equal(s.cpWheelResponse,.14);assert.equal(s.cpWheelFilter,true);assert.equal(s.cpSteerComp,.03);assert.equal(s.cpGameTune153,true);assert.equal(api.restoreGameSteering(s),false);
});
test('calibration is never automatically applied to on-foot profile or to a previously migrated driver',()=>{
 const on=boot('cyberpunk',{cpGameTune153:false,cpSteering:2.3}).api.settings;assert.equal(on.cpSteering,2.3);assert.equal(on.cpGameTunePrevious,undefined);
 const drive=boot('cyberdrive',{cpGameTune153:true,cpSteering:2.3,cpSteerTravel:1.4}).api.settings;assert.equal(drive.cpSteering,2.3);assert.equal(drive.cpSteerTravel,1.4);assert.equal(drive.cpGameTunePrevious,undefined);
});

test('larger controls migrate once, preserve calibration and save custom combined anchor',()=>{
 const {api}=boot('cyberdrive',{cpLarge154:false,cpStudio148:true,cpDriveStickSize:1.5,cpWheelVisualScale:.8,cpCombinedHeight:.9,cpCombinedPedal:false,cpSteerTravel:1.5,cpSteering:1.85,positions:{move:[14,76],cd_combined:[86,84]}});
 const s=api.settings;assert.equal(s.cpDriveStickSize,2);assert.equal(s.cpWheelVisualScale,1);assert.equal(s.cpCombinedHeight,1);assert.equal(s.cpLarge154,true);assert.equal(s.cpSteerTravel,1.5);assert.equal(s.cpSteering,1.85);assert.deepEqual(plain(s.positions.cd_combined),[86,84]);
 assert.equal(boot('cyberdrive',{cpLarge154:true,cpStudio148:true,cpDriveStickSize:1.7,cpCombinedHeight:.85}).api.settings.cpDriveStickSize,1.7);
});
test('larger pedal and wheel use expanded dimensions and avoid other driving controls',()=>{
 const {api}=boot('cyberdrive',{cpStudio148:true,positions:{cd_combined:[86,86]},cpDriveStickSize:2});
 for(const [w,h] of [[956,330],[956,415],[844,390],[667,375],[500,300]]){
   const r={width:w,height:h};const p=api.combinedPedalBox([86,86],r);assert.ok(p.height>h*.28);assert.ok(p.width>Math.min(52,h*.13,w*.10));
   assert.ok(api.driveControlSize('move',88,w,h)>Math.min(132,h*.31));assert.ok(p.x-p.width/2>=0&&p.x+p.width/2<=w);assert.ok(p.y-p.height/2>=0&&p.y+p.height/2<=h);
   for(const c of api.activeConfig().filter(c=>!c[7]&&!['cd_combined','look'].includes(c[0]))){
     const d=c[0]==='move'?api.driveControlSize('move',c[5],w,h):Math.min(c[5],h*.145);
     const x=Math.max(d/2,Math.min(w-d/2,w*c[3]/100)),y=Math.max(d/2,Math.min(h-d/2,h*c[4]/100));
     assert.ok(Math.abs(x-p.x)>=p.width/2+d/2+2||Math.abs(y-p.y)>=p.height/2+d/2+2,w+' '+c[0]);
   }
 }
});
test('forward joystick boundary clicks LS once per excursion and re-arms inside the circle',()=>{
 const {api,touch,advance}=boot('cyberpunk');api.activate();api.fakeStick();const pad=()=>api.read().find(Boolean);
 touch('touchstart',100,200,1);touch('touchmove',100,161,1);assert.equal(pad().buttons[10].value,0);
 touch('touchmove',100,157,1);assert.equal(pad().buttons[10].value,1);assert.ok(pad().axes[1]<-.9);
 advance(160);assert.equal(pad().buttons[10].value,0);touch('touchmove',100,140,1);assert.equal(pad().buttons[10].value,0);
 touch('touchmove',100,170,1);touch('touchmove',125,162,1);assert.equal(pad().buttons[10].value,1);
 touch('touchcancel',125,162,1);assert.equal(pad().buttons[10].value,0);assert.equal(pad().axes[1],0);
});
test('sideways, backward, driving and interaction movement never trigger sprint boundary',()=>{
 for(const [p,mode,dx,dy] of [['cyberpunk','gameplay',60,0],['cyberpunk','gameplay',0,60],['cyberdrive','gameplay',0,-60],['cyberpunk','loot',0,-60]]){
   const {api,touch}=boot(p);api.activate();api.setContext(mode);api.fakeStick();touch('touchstart',100,200,1);touch('touchmove',100+dx,200+dy,1);assert.equal(api.read().find(Boolean).buttons[10].value,0);
 }
});
test('manual sprint remains independent of joystick release',()=>{
 const {api,touch,pointer}=boot('cyberpunk');api.activate();api.fakeStick();const sprint=api.fakeButton('cp_sprint'),pad=()=>api.read().find(Boolean);
 touch('touchstart',100,200,1);touch('touchmove',100,150,1);assert.equal(pad().buttons[10].value,1);
 pointer('pointerdown',380,210,11,sprint);touch('touchend',100,150,1);assert.equal(pad().buttons[10].value,1);
 pointer('pointerup',380,210,11,sprint);assert.equal(pad().buttons[10].value,0);
});

test('brake pressure begins sooner and reaches full pressure at 75 percent downward travel',()=>{
 const {api}=boot('cyberdrive');const p=y=>api.combinedPressure(y,210,32,.08,1,.8,.75,.04);
 assert.equal(p(210).brake,0);assert.equal(p(211).brake,0);assert.ok(p(212).brake>0);
 assert.equal(p(234).brake,1);assert.equal(p(234).gas,0);assert.equal(p(178).gas,1);
 assert.ok(p(226).brake>api.combinedPressure(226,210,32,.08,1).brake);
 for(let d=1;d<=32;d++){assert.ok(p(210+d).brake>=p(209+d).brake);assert.equal(p(210-d).brake,0);}
});

test('fixed combined pedal has no direction toggle and uses RT up and LT down',()=>{
 const {api,pointer}=boot('cyberdrive',{positions:{cd_direction:[93,87],cd_combined:[78,86]}});
 assert.ok(!api.activeConfig().some(c=>c[0]==='cd_direction'));assert.equal(api.settings.positions.cd_direction,undefined);
 api.activate();const pedal=api.fakeButton('cd_combined'),pad=()=>api.read().find(Boolean);
 pointer('pointerdown',380,178,1,pedal);assert.equal(pad().buttons[7].value,1);assert.equal(pad().buttons[6].value,0);
 pointer('pointermove',380,234,1,pedal);assert.equal(pad().buttons[7].value,0);assert.equal(pad().buttons[6].value,1);assert.equal(pedal.dataset.pressure,'100');assert.equal(pedal.style['--pedal-pressure'],'100%');
 pointer('pointerup',380,234,1,pedal);assert.equal(pad().buttons[6].value,0);assert.equal(pedal.dataset.pressure,'0');
});
test('center zone floats without unintended throttle while direct braking stays immediate',()=>{
 const {api,pointer}=boot('cyberdrive');api.activate();const pedal=api.fakeButton('cd_combined'),pad=()=>api.read().find(Boolean);
 pointer('pointerdown',380,215,1,pedal);assert.equal(pad().buttons[7].value,0);assert.equal(pad().buttons[6].value,0);
 pointer('pointermove',380,239,1,pedal);assert.equal(pad().buttons[6].value,1);
 pointer('pointercancel',380,239,1,pedal);assert.equal(pad().buttons[6].value,0);
 pointer('pointerdown',380,234,2,pedal);assert.equal(pad().buttons[6].value,1);api.reset();assert.equal(pad().buttons[6].value,0);
});
test('refinement migrates once without changing steering, movement, sprint, or saved anchors',()=>{
 const old={cpStudio148:true,cpLarge154:true,cpGameTune153:true,cpSteerTravel:1.5,cpSteering:1.85,cpWheelResponse:.05,cpDriveStickSize:2,cpWheelOpacity:0,cpPedalCurve:1,positions:{move:[14,76],cd_combined:[80,85]},swipeGain:4};
 const s=boot('cyberdrive',old).api.settings;assert.equal(s.cpPedalCurve,1.45);assert.equal(s.cpWheelOpacity,.35);assert.equal(s.cpSteering,1.85);assert.equal(s.cpSteerTravel,1.5);assert.equal(s.cpWheelResponse,.05);assert.equal(s.cpDriveStickSize,2);assert.equal(s.swipeGain,4);assert.deepEqual(plain(s.positions),old.positions);
 const after=boot('cyberdrive',{...old,cpRefine156:true,cpPedalCurve:1.6}).api.settings;assert.equal(after.cpPedalCurve,1.6);
 const p=boot('cyberpunk',{cpPedalCurve:1,swipeGain:4}).api.settings;assert.equal(p.cpPedalCurve,1);assert.equal(p.swipeGain,4);
});

test('latest steering sample uses the owned touch and only newer matching pointer samples',()=>{
 const {api}=boot('cyberdrive');const t=api.latestChangedTouch({changedTouches:[{identifier:1,clientX:10},{identifier:2,clientX:90},{identifier:1,clientX:30}]},1);assert.equal(t.clientX,30);
 assert.equal(api.latestChangedTouch({changedTouches:[{identifier:2}]},1),null);
 const ev={pointerId:4,timeStamp:50,clientX:10,getCoalescedEvents:()=>[{pointerId:4,timeStamp:49,clientX:20,clientY:10},{pointerId:9,timeStamp:60,clientX:90,clientY:10},{pointerId:4,timeStamp:51,clientX:30,clientY:10}]};
 const q=api.latestPointerSample(ev);assert.equal(q.sample.clientX,30);assert.equal(q.count,3);assert.equal(q.used,true);
 const stale={pointerId:4,timeStamp:50,getCoalescedEvents:()=>[{pointerId:4,timeStamp:49}]};assert.equal(api.latestPointerSample(stale).used,false);
});
test('Only relevant settings are mounted for each game',()=>{
 assert.doesNotMatch(source,/Live gameplay analysis|Compatibility'|mobileLayout|Chat \/ addon commands/);
 assert.ok(source.includes("drive.hidden=profile!=='cyberdrive'"));
 assert.ok(source.includes("foot.hidden=profile!=='cyberpunk'"));
 assert.ok(source.includes("wowSettings.hidden=!wow"));
});
test('WoW UI mode passes drags and holds without camera or synthetic right click',()=>{
 const {api,touch,advance,mouseEvents}=boot('wow',{cameraMode:'screen',wowNativeLeftDrag190:true});api.activate();assert.ok(api.setWowUiMode(true));assert.equal(api.wowNativeUi(),true);assert.equal(api.canControl(),false);assert.equal(api.screenActive(),false);
 const pad=()=>api.read().find(Boolean);
 assert.ok(!touch('touchstart',200,100,1).prevented);advance(70);const move=touch('touchmove',260,140,1);assert.ok(!move.prevented&&!move.stopped);advance(100);assert.ok(!touch('touchend',260,140,1).prevented);assert.deepEqual(plain(pad().axes),[0,0,0,0]);assert.equal(api.cameraClaimed,false);
 touch('touchstart',210,110,2);advance(650);assert.ok(!touch('touchend',210,110,2).prevented);advance(100);assert.equal(mouseEvents.length,0);
 assert.ok(api.setWowUiMode(false));touch('touchstart',200,100,3);advance(20);touch('touchmove',260,140,3);assert.equal(api.cameraClaimed,true);touch('touchend',260,140,3);assert.equal(api.cameraClaimed,false);
});
test('WoW UI mode clears held inputs and remains isolated from Cyberpunk',()=>{
 const {api}=boot('wow');api.activate();api.btn(2,1);api.setAxis(.8);api.setWowUiMode(true);assert.equal(api.read().find(Boolean).buttons[2].value,0);assert.deepEqual(plain(api.read().find(Boolean).axes),[0,0,0,0]);api.reset('resize');assert.equal(api.wowNativeUi(),true);
 const cp=boot('cyberpunk').api;cp.activate();assert.equal(cp.setWowUiMode(true),false);assert.equal(cp.wowNativeUi(),false);assert.equal(cp.canControl(),true);
});

test('WoW streamlined settings preserve recorded calibration and positions',()=>{
 const pos={move:[7.772435897435896,76.46586345381525],jump:[82.37179487179486,77.67068273092369],interact:[83.85416666666666,54.29718875502009],autorun:[21.474358974358974,90.2008032128514]};
 const saved={positions:pos,swipeGain:4,size:1.25,opacity:.35,wowMoveSize:1.25,wowJumpSize:1,verticalRatio:.65,wowSwipeThreshold:4,swipeStop:35,swipeJitter:.5,wowSteerRun:true,axisMode:'snapshot',cameraMode:'screen',wowNativeLeftDrag190:true,fastTouch114:true,noZones125:true,wowLegacySwipe124:true};
 const {api}=boot('wow',saved);assert.ok(api.fixedProfile());for(const k of Object.keys(saved))assert.deepEqual(plain(api.settings[k]),saved[k],k);
 for(const p of ['cyberpunk','cyberdrive'])assert.ok(boot(p).api.fixedProfile());assert.equal(boot('wow').api.fixedProfile(),true);
 assert.ok(source.includes("if(wowNativeUi())setWowUiMode(false);reset();edit=!edit"));
});

test('WoW legacy swipe passes native pointer and touch release; suppresses only stray left click',()=>{
 const {api,touch,pointer,advance,target,mouseEvents}=boot('wow',{cameraMode:'screen',wowNativeLeftDrag190:true});api.activate();
 assert.ok(!pointer('pointerdown',100,100,1,target).prevented);touch('touchstart',100,100);
 advance(30);assert.ok(pointer('pointermove',150,100,1,target).prevented);assert.ok(touch('touchmove',150,100).prevented);assert.equal(api.cameraClaimed,true);
 assert.ok(!pointer('pointerup',150,100,1,target).prevented);assert.ok(!touch('touchend',150,100).prevented);assert.equal(api.cameraClaimed,false);
 function mouse(type,button){const e={type,button,isTrusted:true,clientX:150,clientY:100,cancelable:true,composedPath:()=>[],preventDefault(){this.defaultPrevented=true;},stopImmediatePropagation(){this.stopped=true;}};target.dispatchEvent(e);return e;}
 for(const type of ['mousedown','mouseup','contextmenu','click']){const e=mouse(type,2);assert.ok(!e.defaultPrevented&&!e.stopped,type);}
 assert.ok(mouse('click',0).defaultPrevented);
});

function rtcFixture(){
 let now=1000;
 const sent=[],failure=new Error('native send failure');
 class DC{
  constructor(label,id=0){Object.assign(this,{label,id,readyState:'connecting',ordered:true,negotiated:false,maxPacketLifeTime:null,maxRetransmits:null,handlers:{}});}
  addEventListener(t,fn){(this.handlers[t]??=[]).push(fn);}
  emit(t){for(const fn of this.handlers[t]||[])fn({});}
  send(data){if(this.readyState!=='open')throw failure;sent.push({dc:this,data});return 123;}
 }
 class PC{
  constructor(){this.handlers={};}
  addEventListener(t,fn){(this.handlers[t]??=[]).push(fn);}
  createDataChannel(label){return new DC(label);}
  setRemoteDescription(desc){this.desc=desc;return 'native-result';}
  remote(dc){for(const fn of this.handlers.datachannel||[])fn({channel:dc});}
 }
 const {api}=boot('wow');
 const probe=api.installRtcProbe({RTCDataChannel:DC,RTCPeerConnection:PC},()=>now);
 return {probe,PC,DC,sent,failure,advance(ms){now+=ms;},now:()=>now};
}

function testInputFrame(kind,framing='single',button=1){
 const pad=kind==='gamepad',absolute=kind==='absolute',offset=pad?16:framing==='single'?10:12;
 const v=new DataView(new ArrayBuffer(offset+(pad?38:absolute?26:18)));
 v.setUint8(0,0x23);v.setUint8(9,pad?0x26:framing==='single'?0x22:0x21);
 if(pad){v.setUint8(13,0x21);v.setUint16(14,38);v.setUint32(offset,12,true);v.setUint16(offset+4,26,true);v.setUint16(offset+10,20,true);v.setUint16(offset+26,85,true);v.setUint16(offset+12,button?0x4000:0,true);}
 else if(absolute){if(framing!=='single')v.setUint16(10,26);v.setUint32(offset,5,true);v.setUint16(offset+4,80);v.setUint16(offset+6,30);v.setUint16(offset+10,100);v.setUint16(offset+12,60);}
 else{v.setUint32(offset,kind==='down'?8:9,true);v.setUint8(offset+4,button);}
 return new Uint8Array(v.buffer);
}
test('Input verification accepts exact mouse button and both absolute frame candidates',()=>{
 const {api}=boot();
 for(const kind of ['down','up'])for(const button of [1,3])assert.deepEqual(plain(api.identifyInputFrame(testInputFrame(kind,'single',button))),{kind:'mouse-'+kind,framing:'single',button});
 for(const framing of ['single','length-delimited'])assert.deepEqual(plain(api.identifyInputFrame(testInputFrame('absolute',framing))),{kind:'mouse-absolute',framing,xy:[80,50],extent:[100,60]});
 assert.deepEqual(plain(api.identifyInputFrame(testInputFrame('gamepad','single',1))),{kind:'gamepad-state',framing:'partially-reliable',xPressed:true});
});
test('Input verification rejects unknown opcodes, invalid coordinates, lengths and reserved fields',()=>{
 const {api}=boot();
 for(const [kind,offset,value] of [['down',0,0],['down',9,0x21],['down',10,3],['down',14,6],['down',15,1],['absolute',18,1],['absolute',14,0xff],['gamepad',42,0]]){const b=testInputFrame(kind);b[offset]=value;assert.equal(api.identifyInputFrame(b),null,kind+':'+offset);}
 assert.equal(api.identifyInputFrame(new Uint8Array(29)),null);assert.equal(api.identifyInputFrame('private text'),null);
});

test('Right click pair derives only from verified native left release, preserving timestamps and source',()=>{
 const {api}=boot();const native=testInputFrame('up','single',1);native[8]=43;native[27]=77;
 const pair=api.makeRightClickPair(native);
 assert.equal(pair.length,2);
 assert.deepEqual(plain(pair.map(p=>api.identifyInputFrame(p))),[{kind:'mouse-down',framing:'single',button:3},{kind:'mouse-up',framing:'single',button:3}]);
 assert.ok(pair.every(p=>p[8]===43&&p[27]===77));assert.equal(native[14],1);
 assert.equal(api.makeRightClickPair(testInputFrame('down')),null);
 assert.equal(api.makeRightClickPair(testInputFrame('up','single',3)),null);
});
test('Stationary hold matches native position/down/up and sends one right click pair',()=>{
 const {api,advance}=boot();let now=0;const events=[],sent=[],dc={};const bridge=api.createWowHoldBridge(()=>now,()=>true,(...a)=>events.push(a));
 const bounds={left:0,top:0,width:100,height:100};const position=testInputFrame('absolute');const down=testInputFrame('down');const up=testInputFrame('up');
 const feed=(b,c=dc)=>bridge.observe(c,api.identifyInputFrame(b),b,p=>sent.push(p));
 bridge.begin(1,80,50,bounds);now=500;feed(position);now=530;feed(down);now=1500;bridge.end(1,81,50);now=1501;feed(up);feed(up);
 assert.equal(sent.length,1);now+=99;advance(99);assert.equal(sent.length,1);now++;advance(1);assert.equal(sent.length,2);assert.equal(events[3][0],'direct-right-click');assert.equal(events[3][3].upAccepted,true);assert.equal(events[3][3].pulseMs,100);
});
test('Bridge rejects short taps, drags, mismatched coordinates, channels, cancel, missing down and late releases',()=>{
 const {api}=boot();
 for(const kind of ['short','drag','wrong-position','channel','cancel','missing-down','late','disabled']){
  let now=0,enabled=true,sends=0;const dc={},bridge=api.createWowHoldBridge(()=>now,()=>enabled,()=>{});
  const feed=(b,c=dc)=>bridge.observe(c,api.identifyInputFrame(b),b,()=>sends++);
  bridge.begin(1,kind==='wrong-position'?10:80,50,{left:0,top:0,width:100,height:100});
  now=500;feed(testInputFrame('absolute'));now=530;if(kind!=='missing-down')feed(testInputFrame('down'));
  if(kind==='drag')bridge.move(1,98,50);if(kind==='cancel')bridge.cancel();
  now=kind==='short'?600:1600;
  bridge.end(1,80,50);if(kind==='disabled')enabled=false;if(kind==='late')now+=301;
  feed(testInputFrame('up'),kind==='channel'?{}:dc);
  assert.equal(sends,(['short','drag','channel','late'].includes(kind)?1:0),kind);
 }
});
test('RTC observer sends direct pair only after native release and does not recurse',()=>{
 const {api}=boot();const {probe,PC,sent,now,advance}=rtcFixture();
 const pc=new PC(),dc=pc.createDataChannel('unknown');dc.readyState='open';
 let release;const bridge=api.createWowHoldBridge(now,()=>true,()=>{},(fn,ms)=>{if(ms===100)release=fn;return ms;},()=>{});probe.setMouseObserver(bridge.observe);
 bridge.begin(1,80,50,{left:0,top:0,width:100,height:100});
 advance(500);dc.send(testInputFrame('absolute'));advance(30);dc.send(testInputFrame('down'));advance(900);bridge.end(1,80,50);advance(1);assert.equal(dc.send(testInputFrame('up')),undefined);
 assert.equal(sent.length,2);advance(100);release();assert.equal(sent.length,3);assert.deepEqual(plain(sent.slice(1).map(x=>api.identifyInputFrame(x.data).button)),[3,3]);
 
});

test('Right-click frames use separate session timestamps anchored to native send time',()=>{
 const {api}=boot(),native=testInputFrame('up');const v=new DataView(native.buffer);v.setBigUint64(1,9000000n);v.setBigUint64(20,8990000n);
 const pair=api.makeRightClickPair(native);api.stampRightPacket(pair[0],0);api.stampRightPacket(pair[1],100);
 for(const [i,b] of pair.entries()){const q=new DataView(b.buffer);const expected=i===0?9000001n:9100001n;assert.equal(q.getBigUint64(1),expected);assert.equal(q.getBigUint64(20),expected);}
 assert.equal(v.getBigUint64(1),9000000n);assert.equal(v.getBigUint64(20),8990000n);
});
test('Cancel releases a held right button exactly once even before timer fires',()=>{
 const {api,advance}=boot();let now=0;const sent=[],events=[],dc={};const bridge=api.createWowHoldBridge(()=>now,()=>true,(...a)=>events.push(a));const feed=b=>bridge.observe(dc,api.identifyInputFrame(b),b,p=>sent.push(p));
 bridge.begin(1,80,50,{left:0,top:0,width:100,height:100});now=500;feed(testInputFrame('absolute'));feed(testInputFrame('down'));now=1000;bridge.end(1,80,50);feed(testInputFrame('up'));assert.equal(sent.length,1);
 bridge.cancel();assert.equal(sent.length,2);assert.ok(new DataView(sent[1].buffer).getBigUint64(1)>new DataView(sent[0].buffer).getBigUint64(1));
 advance(150);bridge.cancel();assert.equal(sent.length,2);assert.equal(events[3][3].releaseReason,'cancel');
});
test('Stable late hold tolerates slight drift, not normal early swipes or large movements',()=>{
 const {api}=boot();let now=0;const bridge=api.createWowHoldBridge(()=>now,()=>true,()=>{});bridge.begin(1,80,50,{left:0,top:0,width:100,height:100});now=100;assert.equal(bridge.protectCamera(85,50),false);now=350;assert.equal(bridge.protectCamera(85,50),true);assert.equal(bridge.protectCamera(93,50),false);bridge.move(1,93,50);assert.equal(bridge.protectCamera(85,50),false);
});

test('Deferred left down is restored before native drag movement',()=>{
 const {api}=boot(),{probe,PC,sent,now,advance}=rtcFixture();const pc=new PC(),dc=pc.createDataChannel('unknown');dc.readyState='open';
 const bridge=api.createWowHoldBridge(now,()=>true,()=>{},()=>1,()=>{});probe.setMouseObserver(bridge.observe);
 bridge.begin(1,80,50,{left:0,top:0,width:100,height:100});
 advance(500);dc.send(testInputFrame('absolute'));advance(30);dc.send(testInputFrame('down'));
 assert.equal(sent.length,1);bridge.move(1,95,50);assert.equal(sent.length,2);
 dc.send(testInputFrame('absolute'));bridge.end(1,95,50);dc.send(testInputFrame('up'));
 assert.deepEqual(plain(sent.map(x=>api.identifyInputFrame(x.data).kind)),['mouse-absolute','mouse-down','mouse-absolute','mouse-up']);assert.equal(api.identifyInputFrame(sent[1].data).button,1);
});
test('Quick tap passes native down/up without buffering',()=>{
 const {api}=boot(),{probe,PC,sent,now,advance}=rtcFixture();const pc=new PC(),dc=pc.createDataChannel('unknown');dc.readyState='open';
 const bridge=api.createWowHoldBridge(now,()=>true,()=>{},()=>1,()=>{});probe.setMouseObserver(bridge.observe);
 bridge.begin(1,80,50,{left:0,top:0,width:100,height:100});advance(60);bridge.end(1,80,50);
 dc.send(testInputFrame('absolute'));dc.send(testInputFrame('down'));dc.send(testInputFrame('up'));
 assert.equal(sent.length,3);assert.deepEqual(plain(sent.slice(1).map(x=>api.identifyInputFrame(x.data).button)),[1,1]);
});

test('WoW starts in gameplay with a shared native-touch switch',()=>{
 const {api}=boot();api.activate();assert.equal(api.wowNativeUi(),false);
 assert.ok(!source.includes('const wowUiButton='));assert.ok(!source.includes('Tap UI for interface'));
 assert.ok(source.includes('Native mouse / touch mode'));
});

test('Preview version visible and screen recovery removed',()=>{assert.ok(source.includes("Touch controls · v1.1.221"));for(const key of ['recoveryPanel','recoveryPill','createRecoveryBurst','resumeAttemptReady','findResume','navigator.wakeLock','prompt.click()','recoveryCheckSafe','session-blocked'])assert.ok(!source.includes(key),key);for(const profile of names){const {api}=boot(profile,{autoResume:true,keepScreenAwake:true});assert.ok(!('autoResume' in api.settings));assert.ok(!('keepScreenAwake' in api.settings));}});

test('WoW Forever, Retail and Cyberpunk modes are selectable; retired selection safely falls back',()=>{for(const p of ['starfield','witcher','standard']){const {api,storage}=boot(p);assert.equal(api.profile,'wow');assert.equal(storage.get('cloud-touch-profile-v110'),'wow');assert.deepEqual(Object.keys(api.configs),names);}assert.ok(source.includes("[['wow','WoW Forever'],['wowretail','WoW Retail'],['cyberpunk','Cyberpunk 2077 — On foot'],['cyberdrive','Cyberpunk 2077 — Driving']]"));});

// Inventory input order can differ across Safari/GFN builds. Use the same
// verified mouse packet fixture and real RTC observer path as the other tests.
for(const timing of ['early-down','post-release-pair','hold-down'])test('WoW inventory hold emits a single right-click for '+timing,()=>{
 const {api}=boot(),{probe,PC,sent,now,advance}=rtcFixture();const dc=new PC().createDataChannel('unknown');dc.readyState='open';let release;
 const bridge=api.createWowHoldBridge(now,()=>true,()=>{},(fn,ms)=>{if(ms===100)release=fn;return ms;},()=>{});probe.setMouseObserver(bridge.observe);
 bridge.begin(1,80,50,{left:0,top:0,width:100,height:100});
 const pairDown=()=>{dc.send(testInputFrame('absolute'));dc.send(testInputFrame('down'));};
 if(timing==='early-down'){advance(30);pairDown();advance(770);}else if(timing==='hold-down'){advance(500);pairDown();advance(300);}else advance(800);
 bridge.end(1,80,50);if(timing==='post-release-pair'){advance(20);pairDown();}dc.send(testInputFrame('up'));
 assert.equal(typeof release,'function');advance(100);release();assert.deepEqual(plain(sent.map(x=>api.identifyInputFrame(x.data).kind)),['mouse-absolute','mouse-down','mouse-up']);assert.deepEqual(plain(sent.slice(1).map(x=>api.identifyInputFrame(x.data).button)),[3,3]);
});
test('Early native down on a short touch is restored as an ordinary left click',()=>{
 const {api}=boot(),{probe,PC,sent,now,advance}=rtcFixture();const dc=new PC().createDataChannel('unknown');dc.readyState='open';const bridge=api.createWowHoldBridge(now,()=>true,()=>{},()=>1,()=>{});probe.setMouseObserver(bridge.observe);
 bridge.begin(1,80,50,{left:0,top:0,width:100,height:100});advance(20);dc.send(testInputFrame('absolute'));dc.send(testInputFrame('down'));advance(80);bridge.end(1,80,50);dc.send(testInputFrame('up'));assert.deepEqual(plain(sent.slice(1).map(x=>api.identifyInputFrame(x.data).button)),[1,1]);
});
test('Unrelated gamepad reports do not cancel a matched inventory hold',()=>{
 const {api}=boot();let now=0;const sent=[],dc={},pad={};let finish;const bridge=api.createWowHoldBridge(()=>now,()=>true,()=>{},(fn,ms)=>{if(ms===100)finish=fn;return ms;},()=>{});const feed=(b,c=dc)=>bridge.observe(c,api.identifyInputFrame(b),b,p=>sent.push(p));
 bridge.begin(1,80,50,{left:0,top:0,width:100,height:100});now=20;feed(testInputFrame('absolute'));assert.equal(feed(testInputFrame('down')),true);now=200;assert.equal(feed(testInputFrame('gamepad'),pad),false);now=800;bridge.end(1,80,50);assert.equal(feed(testInputFrame('up')),true);now=900;finish();assert.deepEqual(plain(sent.map(p=>api.identifyInputFrame(p).button)),[3,3]);
});

test('Companion layout applies only explicit overrides, once per revision and per profile',()=>{const {api}=boot();const target={positions:{move:[10,75],jump:[70,80]},size:1,opacity:.5};const preset={revision:'100',controls:{move:{scale:1.3},jump:{position:[90,60]},bad:{scale:1.4}}};assert.equal(api.applyCompanionLayout(target,'wow',preset),true);assert.deepEqual(plain(target.positions),{move:[10,75],jump:[90,60]});assert.deepEqual(plain(target.controlScales),{move:1.3});assert.equal(target.opacity,.5);target.positions.jump=[88,65];assert.equal(api.applyCompanionLayout(target,'wow',preset),false);assert.deepEqual(plain(target.positions.jump),[88,65]);assert.equal(api.applyCompanionLayout(target,'wow',{revision:'101',controls:{move:{scale:9},jump:{position:[-1,50]}}}),false);});
test('Embedded layouts apply to inactive profiles and preserve existing tuning',()=>{const payload={wow:{revision:'200',controls:{jump:{position:[90,61],scale:1.4}}},cyberpunk:{revision:'201',controls:{cp_aim:{position:[70,55],scale:.8}}}};const script=source.replace('const companionLayout = null; // CLOUD_TOUCH_LAYOUT_PAYLOAD','const companionLayout = '+JSON.stringify(payload)+'; // CLOUD_TOUCH_LAYOUT_PAYLOAD');const {api,storage}=boot('wow',{swipeGain:3},script);assert.deepEqual(plain(api.settings.positions.jump),[90,61]);assert.equal(api.controlScale('jump'),1.4);assert.equal(api.settings.swipeGain,3);const cyber=JSON.parse(storage.get(keys[1]));assert.deepEqual(cyber.positions.cp_aim,[70,55]);assert.equal(cyber.controlScales.cp_aim,.8);assert.equal(JSON.parse(storage.get(keys[2])).companionLayoutRevision,undefined);});

test('C1 hidden document cannot accept a new overlay control',()=>{const {api,document}=boot();api.activate();document.hidden=true;assert.equal(api.canControl(),false);});

test('C2 hidden document returns neutral output in every axis mode',()=>{for(const mode of ['snapshot','fresh','live']){const {api,document}=boot();api.activate();api.setMode(mode);api.btn(5,1);api.setAxis(.8);document.hidden=true;const p=api.read().find(Boolean);assert.deepEqual(plain(p.axes),[0,0,0,0]);assert.ok(p.buttons.every(b=>b.value===0));}});

test('C3 lost pointer capture releases held buttons at window routing',()=>{const {api,pointer}=boot('cyberpunk');api.activate();const e=api.fakeButton('cp_jump');pointer('pointerdown',400,200,4,e);assert.equal(api.read().find(Boolean).buttons[0].pressed,true);pointer('lostpointercapture',400,200,4,e);assert.equal(api.read().find(Boolean).buttons[0].pressed,false);});

test('C4 reused pointer outside overlay is not swallowed after reset',()=>{const {api,pointer,target}=boot();api.activate();const e=api.fakeButton('jump');pointer('pointerdown',380,220,7,e);api.reset();const q=pointer('pointerdown',250,150,7,target);assert.ok(!q.prevented);assert.equal(api.read().find(Boolean).buttons[0].pressed,false);});

test('C8 Forever inventory hold remains eligible in native mouse mode when no overlay control is held',()=>{const {api}=boot();api.activate();api.setMenu('inventory');assert.equal(api.wowHoldEligible(),true);});

test('C10 layout reset clears imported per-control scaling as well as position overrides',()=>{assert.ok(source.includes('settings.positions={};settings.controlScales={};save();layout();'));});

test('V177 hold-to-aim preference survives profile loading and releases LT normally',()=>{const {api,pointer}=boot('cyberpunk',{cpAimToggle:false});api.activate();assert.equal(api.settings.cpAimToggle,false);const e=api.fakeButton('cp_aim'),pad=()=>api.read().find(Boolean);pointer('pointerdown',380,200,1,e);assert.ok(pad().buttons[6].pressed);pointer('pointerup',380,200,1,e);assert.ok(!pad().buttons[6].pressed);});

test('V179 optional Cyberpunk Fire control sends RT and releases it, and stays out of other profiles',()=>{const {api,pointer}=boot('cyberpunk',{cpFireAlways:true});api.activate();assert.ok(api.activeConfig().some(c=>c[0]==='cp_fire'&&!c[7]));const e=api.fakeButton('cp_fire'),pad=()=>api.read().find(Boolean);pointer('pointerdown',380,200,1,e);assert.ok(pad().buttons[7].pressed);pointer('pointermove',400,210,1,e);assert.notEqual(pad().axes[2],0);pointer('pointerup',400,210,1,e);assert.ok(!pad().buttons[7].pressed);assert.equal(pad().axes[2],0);assert.ok(!boot('wow').api.activeConfig().some(c=>c[0]==='cp_fire'));});

test('V180 manual RT remains held when a prior short double-tap pulse expires',()=>{const {api,pointer,touch,advance}=boot('cyberpunk',{cpFireAlways:true});api.activate();const e=api.fakeButton('cp_fire'),pad=()=>api.read().find(Boolean);touch('touchstart',370,140,1);advance(30);touch('touchend',370,140,1);advance(80);touch('touchstart',370,140,2);advance(15);touch('touchend',370,140,2);pointer('pointerdown',380,200,9,e);advance(150);assert.ok(pad().buttons[7].pressed);pointer('pointerup',380,200,9,e);assert.ok(!pad().buttons[7].pressed);});

test('V181 disabling double-tap fire preserves camera swipes and manual RT',()=>{const {api,touch,advance,pointer}=boot('cyberpunk',{cpDoubleTapFire:false});api.activate();api.setExtras(true);const pad=()=>api.read().find(Boolean);touch('touchstart',370,140,1);advance(30);touch('touchend',370,140,1);advance(80);touch('touchstart',370,140,2);assert.ok(!pad().buttons[7].pressed);touch('touchmove',400,150,2);assert.notEqual(pad().axes[2],0);touch('touchend',400,150,2);const e=api.fakeButton('cp_fire');pointer('pointerdown',380,200,4,e);assert.ok(pad().buttons[7].pressed);pointer('pointerup',380,200,4,e);assert.ok(!pad().buttons[7].pressed);});

test('V184 hidden overlay does not accept controller input and Cyberpunk exposes native touch access',()=>{const {api}=boot('cyberpunk');api.activate();api.setVisible(false);assert.equal(api.canControl(),false);assert.equal(mountedOverlay().byLabel('Native mouse / touch mode').hidden||false,false);});

test('V185 invalid and out-of-range button values cannot leak into Gamepad API',()=>{const {api}=boot();api.activate();api.btn(6,NaN);assert.equal(api.read().find(Boolean).buttons[6].value,0);api.btn(6,5);assert.equal(api.read().find(Boolean).buttons[6].value,1);api.btn(6,-1);assert.equal(api.read().find(Boolean).buttons[6].value,0);api.btn(99,1);assert.equal(api.read().find(Boolean).buttons.length,17);});

test('V186 inventory hold threshold can be configured while default timing is retained',()=>{const {api}=boot();let now=0;const sent=[],dc={};let finish;const bridge=api.createWowHoldBridge(()=>now,()=>true,()=>{},(fn,ms)=>{if(ms===100)finish=fn;return ms;},()=>{},()=>450);const feed=b=>bridge.observe(dc,api.identifyInputFrame(b),b,p=>sent.push(p));bridge.begin(1,80,50,{left:0,top:0,width:100,height:100});now=20;feed(testInputFrame('absolute'));feed(testInputFrame('down'));now=500;bridge.end(1,80,50);assert.equal(feed(testInputFrame('up')),true);now=600;finish();assert.deepEqual(plain(sent.map(p=>api.identifyInputFrame(p).button)),[3,3]);});

test('V187 release of explicit Fire does not cancel still-held gesture Fire',()=>{const {api,touch,pointer,advance}=boot('cyberpunk',{cpFireAlways:true});api.activate();const e=api.fakeButton('cp_fire'),pad=()=>api.read().find(Boolean);touch('touchstart',370,140,1);advance(30);touch('touchend',370,140,1);advance(80);touch('touchstart',370,140,2);assert.ok(pad().buttons[7].pressed);pointer('pointerdown',380,200,9,e);pointer('pointerup',380,200,9,e);assert.ok(pad().buttons[7].pressed);advance(150);touch('touchend',370,140,2);assert.ok(!pad().buttons[7].pressed);});

test('V188 hidden controls report neutral immediately without depending on UI reset',()=>{const {api}=boot('cyberpunk');api.activate();api.btn(7,1);api.setAxis(.8);api.setVisible(false);const p=api.read().find(Boolean);assert.deepEqual(plain(p.axes),[0,0,0,0]);assert.ok(p.buttons.every(b=>b.value===0));});

test('V189 touch ID reused outside an old button is delivered natively',()=>{const {api,touch,target}=boot();api.activate();const e=api.fakeButton('jump');touch('touchstart',380,200,7,e);api.reset();const q=touch('touchstart',250,150,7,target);assert.ok(!q.prevented);});

test('V190 exposed axis values are finite and bounded in snapshot and fresh modes',()=>{for(const mode of ['snapshot','fresh']){const {api}=boot();api.activate();api.setMode(mode);api.setAxis(NaN);assert.equal(api.read().find(Boolean).axes[0],0);api.setAxis(9);assert.equal(api.read().find(Boolean).axes[0],1);api.setAxis(-9);assert.equal(api.read().find(Boolean).axes[0],-1);}});

test('V191 live axes normalize corrupted values in place',()=>{const {api}=boot();api.activate();api.setMode('live');api.setAxis(Infinity);assert.equal(api.read().find(Boolean).axes[0],0);api.setAxis(-5);assert.equal(api.read().find(Boolean).axes[0],-1);});

test('V192 null coalesced samples do not crash pointer handling',()=>{const {api}=boot();const e={pointerId:1,timeStamp:20,getCoalescedEvents:()=>[null,{pointerId:1,timeStamp:19}]};assert.equal(api.latestPointerSample(e).sample,e);});

test('V193 stale joystick pointer ownership is cleared at new pointerdown',()=>{assert.ok(source.includes("if(type==='pointerdown')ownedStickPointers.delete(ev.pointerId);"));});

test('V194 older embedded companion layout cannot overwrite a newer applied layout',()=>{const {api}=boot();const target={positions:{jump:[88,65]},companionLayoutRevision:'200'};assert.equal(api.applyCompanionLayout(target,'wow',{revision:'100',controls:{jump:{position:[90,60]}}}),false);assert.deepEqual(plain(target.positions.jump),[88,65]);});

test('V195 inherited layout controls cannot be applied',()=>{const {api}=boot();const target={positions:{}};const controls=Object.create({jump:{position:[90,60]}});assert.equal(api.applyCompanionLayout(target,'wow',{revision:'100',controls}),false);});

test('V196 malformed radial coordinates return a neutral vector',()=>{const {api}=boot('cyberpunk');assert.deepEqual(plain(api.radialVector(NaN,20,65)),[0,0]);assert.deepEqual(plain(api.radialVector(20,Infinity,65)),[0,0]);});

test('V197 missing native release cannot leave a deferred inventory down buffered for five seconds',()=>{const {api,advance}=boot();let now=0;const sent=[],dc={};const bridge=api.createWowHoldBridge(()=>now,()=>true,()=>{},undefined,undefined);const feed=b=>bridge.observe(dc,api.identifyInputFrame(b),b,p=>sent.push(p));bridge.begin(1,80,50,{left:0,top:0,width:100,height:100});now=30;feed(testInputFrame('absolute'));feed(testInputFrame('down'));now=700;advance(700);bridge.end(1,80,50);now=1001;advance(301);assert.equal(sent.length,0);});

test('V198 duplicate end cannot reschedule a completed inventory gesture',()=>{const {api}=boot();let now=0,count=0;const b=api.createWowHoldBridge(()=>now,()=>true,()=>{},()=>++count,()=>{});b.begin(1,80,50,{left:0,top:0,width:100,height:100});now=700;b.end(1,80,50);const n=count;now=800;b.end(1,80,50);assert.equal(count,n);});

test('V199 malformed WoW positions do not survive profile loading',()=>{for(const p of names){const {api}=boot(p,{positions:null});assert.deepEqual(plain(api.settings.positions),{});}});

test('V200 bad saved anchors are dropped while valid anchors survive',()=>{for(const p of names){const {api}=boot(p,{positions:{jump:['bad',70],move:[null,75],valid:[25,65]},cpStudio148:true});assert.equal(api.settings.positions.jump,undefined);assert.equal(api.settings.positions.move,undefined);assert.deepEqual(plain(api.settings.positions.valid),[25,65]);}});

test('V201 corrupted global size falls back and extreme sizes are bounded',()=>{for(const p of names){assert.equal(boot(p,{size:'bad',cpStudio148:true}).api.settings.size,1);assert.equal(boot(p,{size:20,cpStudio148:true}).api.settings.size,1.4);assert.equal(boot(p,{size:.1,cpStudio148:true}).api.settings.size,.65);}});

test('V202 malformed or extreme opacity cannot make gameplay controls invisible',()=>{for(const p of names){assert.equal(boot(p,{opacity:'bad',cpStudio148:true}).api.settings.opacity,.55);assert.equal(boot(p,{opacity:0,cpStudio148:true}).api.settings.opacity,.2);assert.equal(boot(p,{opacity:9,cpStudio148:true}).api.settings.opacity,1);}});

test('V203 changing a returned snapshot button cannot modify the internal controller state',()=>{const {api}=boot();api.activate();api.setMode('snapshot');api.btn(5,1);const p=api.read().find(Boolean);p.buttons[5].value=0;p.buttons[5].pressed=false;assert.equal(api.read().find(Boolean).buttons[5].value,1);assert.ok(api.read().find(Boolean).buttons[5].pressed);});

test('V204 nonfinite Cyberpunk swipe coordinates produce zero output',()=>{const {api}=boot('cyberpunk');for(const [x,y,dt] of [[NaN,1,16],[1,Infinity,16],[1,1,NaN]])assert.deepEqual(plain(api.cyberVector(x,y,dt)),[0,0]);});

test('V205 invalid pedal coordinates return neutral gas and brake',()=>{const {api}=boot('cyberdrive');const v=api.combinedPressure(NaN,210,32);assert.equal(v.gas,0);assert.equal(v.brake,0);assert.equal(v.raw,0);});

test('V206 disabling double-tap prevents collecting a stale first tap',()=>{const {api,touch,advance}=boot('cyberpunk',{cpDoubleTapFire:false});api.activate();touch('touchstart',370,140,1);advance(30);touch('touchend',370,140,1);api.settings.cpDoubleTapFire=true;advance(70);touch('touchstart',370,140,2);assert.ok(!api.read().find(Boolean).buttons[7].pressed);});

test('V207 steering reference remains independent of later visual size changes',()=>{const {api}=boot('cyberdrive',{cpStudio148:true,size:1.2});assert.equal(api.settings.cpSteerReferenceSize,1.2);api.settings.size=.8;assert.equal(api.settings.cpSteerReferenceSize,1.2);});

test('V208 invalid steering inputs return finite neutral output',()=>{const {api}=boot('cyberdrive');assert.deepEqual(plain(api.driveSteering(NaN,0,.02,1.5,0,false)),{raw:0,output:0,filtered:false});assert.equal(api.driveSteering(.5,0,1,1.5,0,false).output,0);});

test('V214 explicit Fire appears only when requested or gesture firing is disabled',()=>{const {api}=boot('cyberpunk',{cpFireAlways:true});assert.equal(api.activeConfig().find(c=>c[0]==='cp_fire')[7],false);assert.ok(!boot('cyberpunk').api.activeConfig().some(c=>c[0]==='cp_fire'));assert.ok(boot('cyberpunk',{cpDoubleTapFire:false}).api.activeConfig().some(c=>c[0]==='cp_fire'&&!c[7]));});

test('V215 opt-in short tap duration preserves a quick jump for a controller poll',()=>{const {api,pointer,advance}=boot('wow',{minimumTapMs:80});api.activate();const e=api.fakeButton('jump'),pad=()=>api.read().find(Boolean);pointer('pointerdown',380,200,1,e);advance(10);pointer('pointerup',380,200,1,e);assert.ok(pad().buttons[0].pressed);advance(70);assert.ok(!pad().buttons[0].pressed);});

test('V216 a second digital press does not inherit a previous delayed release',()=>{const {api,pointer,advance}=boot('wow',{minimumTapMs:80});api.activate();const e=api.fakeButton('jump'),pad=()=>api.read().find(Boolean);pointer('pointerdown',380,200,1,e);advance(5);pointer('pointerup',380,200,1,e);advance(20);pointer('pointerdown',380,200,2,e);advance(100);assert.ok(pad().buttons[0].pressed);pointer('pointercancel',380,200,2,e);assert.ok(!pad().buttons[0].pressed);});

test('V217 timed-out inventory gesture cannot create an orphan remote mouse down',()=>{const {api,advance}=boot();let now=0;const sent=[],dc={};const bridge=api.createWowHoldBridge(()=>now,()=>true,()=>{});const feed=b=>bridge.observe(dc,api.identifyInputFrame(b),b,p=>sent.push(p));bridge.begin(1,80,50,{left:0,top:0,width:100,height:100});now=30;feed(testInputFrame('absolute'));feed(testInputFrame('down'));now=700;advance(700);bridge.end(1,80,50);now=1001;advance(301);assert.equal(sent.length,0);});

test('V218 duplicate end with stray coordinates does not cancel a qualified release',()=>{const {api}=boot();let now=0;const sent=[],dc={};let finish;const b=api.createWowHoldBridge(()=>now,()=>true,()=>{},(fn,ms)=>{if(ms===100)finish=fn;return ms;},()=>{});const feed=p=>b.observe(dc,api.identifyInputFrame(p),p,q=>sent.push(q));b.begin(1,80,50,{left:0,top:0,width:100,height:100});now=30;feed(testInputFrame('absolute'));feed(testInputFrame('down'));now=700;b.end(1,80,50);b.end(1,20,20);assert.equal(feed(testInputFrame('up')),true);now=800;finish();assert.deepEqual(plain(sent.map(p=>api.identifyInputFrame(p).button)),[3,3]);});

test('V219 disabling the WoW hold bridge leaves native touch interaction eligible',()=>{const {api}=boot('wow',{wowHoldEnabled:false});api.activate();assert.equal(api.wowHoldEligible(),false);assert.equal(api.screenActive(),false);assert.ok(api.canControl());});

test('V220 WoW camera mode setting is available and native mode leaves surface swipes untouched',()=>{const {api,touch,advance}=boot('wow',{cameraMode:'native'});api.activate();touch('touchstart',220,140,1);advance(30);const q=touch('touchmove',280,140,1);assert.ok(!q.prevented&&!q.stopped);assert.equal(api.cameraClaimed,false);});

test('V221 remapping Interact is accessible and respects user-defined native button',()=>{const {api,pointer}=boot('wow',{wowInteractBinding:'5'});api.activate();const e=api.fakeButton('interact'),pad=()=>api.read().find(Boolean);pointer('pointerdown',380,200,1,e);assert.ok(pad().buttons[5].pressed&&!pad().buttons[2].pressed);pointer('pointerup',380,200,1,e);assert.ok(!pad().buttons[5].pressed);});

test('V223 configurable stationary hold tolerance rejects drift beyond chosen threshold',()=>{const {api}=boot();let now=0;const b=api.createWowHoldBridge(()=>now,()=>true,()=>{},()=>1,()=>{},()=>650,()=>8);b.begin(1,80,50,{left:0,top:0,width:100,height:100});now=350;assert.ok(b.protectCamera(87,50));b.move(1,89,50);assert.equal(b.protectCamera(87,50),false);});

test('V224 individual control scale edits are isolated and validated',()=>{const {api}=boot('wow');assert.equal(typeof api.setIndividualScale,'function');assert.equal(api.setIndividualScale('jump',1.35),true);assert.equal(api.controlScale('jump'),1.35);assert.equal(api.controlScale('move'),1);assert.equal(api.setIndividualScale('fake',1.2),false);assert.equal(api.setIndividualScale('jump',3),false);assert.equal(api.controlScale('jump'),1.35);});

test('V225 resetting a single control preserves unrelated positions and sizes',()=>{const {api}=boot('wow',{positions:{jump:[80,60],move:[10,75]},controlScales:{jump:1.3,move:1.2}});assert.equal(typeof api.resetIndividualLayout,'function');assert.equal(api.resetIndividualLayout('jump'),true);assert.equal(api.settings.positions.jump,undefined);assert.equal(api.controlScale('jump'),1);assert.deepEqual(plain(api.settings.positions.move),[10,75]);assert.equal(api.controlScale('move'),1.2);assert.equal(api.resetIndividualLayout('fake'),false);});

test('V227 malformed coalesced pointer coordinates cannot replace valid steering sample',()=>{const {api}=boot('cyberdrive');const valid={pointerId:4,timeStamp:52,clientX:30,clientY:20};const ev={pointerId:4,timeStamp:50,clientX:10,clientY:20,getCoalescedEvents:()=>[valid,{pointerId:4,timeStamp:53,clientX:NaN,clientY:20},{pointerId:4,timeStamp:54,clientX:30,clientY:Infinity}]};assert.equal(api.latestPointerSample(ev).sample,valid);});

test('V231 native touch hint is only shown with toolbar expanded and settings closed',()=>{assert.ok(source.includes('modeHint.hidden=visible||!panel.hidden||!toolbarExpanded;'));});

test('V232 malformed camera axis does not contaminate internal diagnostics',()=>{const {api}=boot('cyberpunk');api.activate();api.cameraAxis(NaN,Infinity);assert.deepEqual(plain(api.read().find(Boolean).axes),[0,0,0,0]);api.cameraAxis(8,-5);assert.deepEqual(plain(api.read().find(Boolean).axes),[0,0,1,-1]);assert.ok(source.includes('x=Number.isFinite(x)?clamp(x,-1,1):0;y=Number.isFinite(y)?clamp(y,-1,1):0;[x,y]=wowCamera'));});

test('V233 malformed saved scale values are dropped without disturbing valid values',()=>{const {api}=boot('wow',{controlScales:{jump:'invalid',move:1.3,interact:9,autorun:null}});assert.deepEqual(plain(api.settings.controlScales),{move:1.3});assert.equal(api.controlScale('jump'),1);});

test('V234 individual position editor validates and preserves unrelated settings',()=>{const {api}=boot('wow');assert.equal(typeof api.setIndividualPosition,'function');assert.equal(api.setIndividualPosition('jump',89,70),true);assert.deepEqual(plain(api.settings.positions.jump),[89,70]);assert.deepEqual(plain(api.settings.positions.move),[10,75]);assert.equal(api.setIndividualPosition('jump',100,70),false);assert.equal(api.setIndividualPosition('unknown',70,70),false);});

test('V235 layout preview never enables gameplay pointer input while settings are open',()=>{assert.ok(source.includes(':host(.settings-open.layout-preview) .hud{visibility:visible;pointer-events:none}'));assert.ok(source.includes("root.classList.toggle('layout-preview',scaleDetails.open)"));});

test('V236 collision detector reports intersecting controls but ignores edge contact and hidden targets',()=>{const {api}=boot();assert.equal(typeof api.controlOverlaps,'function');const rows=[{id:'a',x:20,y:20,w:30,h:30},{id:'b',x:35,y:20,w:20,h:20},{id:'c',x:60,y:20,w:20,h:20},{id:'d',x:20,y:20,w:30,h:30,hidden:true}];assert.deepEqual(plain(api.controlOverlaps(rows)),[['a','b']]);});

test('V242 scanner hold option presses LB only while finger is down',()=>{const {api,pointer}=boot('cyberpunk',{cpScanToggle:false});api.activate();const e=api.fakeButton('cp_scan'),pad=()=>api.read().find(Boolean);pointer('pointerdown',380,200,1,e);assert.ok(pad().buttons[4].pressed);pointer('pointerup',380,200,1,e);assert.ok(!pad().buttons[4].pressed);});

test('V243 held scanner suppresses double tap firing and preserves scanner input',()=>{const {api,touch,pointer,advance}=boot('cyberpunk',{cpScanToggle:false});api.activate();const e=api.fakeButton('cp_scan'),pad=()=>api.read().find(Boolean);pointer('pointerdown',380,200,9,e);touch('touchstart',370,140,1);advance(30);touch('touchend',370,140,1);advance(80);touch('touchstart',370,140,2);assert.ok(pad().buttons[4].pressed&&!pad().buttons[7].pressed);touch('touchend',370,140,2);pointer('pointerup',380,200,9,e);assert.ok(!pad().buttons[4].pressed);});

test('V244 a smaller floating movement zone leaves more area for camera control',()=>{const {api,touch,advance}=boot('cyberpunk',{cpMoveZone:.30});api.activate();api.fakeStick();touch('touchstart',180,160,1);advance(40);touch('touchmove',210,160,1);const p=api.read().find(Boolean);assert.equal(p.axes[0],0);assert.notEqual(p.axes[2],0);});

test('V245 tighter double-tap distance prevents firing after a tap far from the first',()=>{const {api,touch,advance}=boot('cyberpunk',{cpTapDistance:40});api.activate();touch('touchstart',370,140,1);advance(30);touch('touchend',370,140,1);advance(80);touch('touchstart',430,140,2);assert.ok(!api.read().find(Boolean).buttons[7].pressed);});

test('V247 holding aim permits independent screen swipe until an actual button drag claims camera',()=>{const {api,pointer,touch,advance}=boot('cyberpunk',{cpAimToggle:false});api.activate();const aim=api.fakeButton('cp_aim'),pad=()=>api.read().find(Boolean);pointer('pointerdown',380,200,9,aim);touch('touchstart',340,130,1);advance(25);touch('touchmove',390,145,1);assert.ok(pad().buttons[6].pressed);assert.notEqual(pad().axes[2],0);touch('touchend',390,145,1);assert.equal(pad().axes[2],0);pointer('pointerup',380,200,9,aim);assert.ok(!pad().buttons[6].pressed);});

test('V248 scanner hold can drag camera without releasing LB',()=>{const {api,pointer,advance}=boot('cyberpunk',{cpScanToggle:false});api.activate();const scan=api.fakeButton('cp_scan'),pad=()=>api.read().find(Boolean);pointer('pointerdown',380,200,1,scan);advance(30);pointer('pointermove',420,220,1,scan);assert.ok(pad().buttons[4].pressed);assert.notEqual(pad().axes[2],0);pointer('pointerup',420,220,1,scan);assert.ok(!pad().buttons[4].pressed);assert.equal(pad().axes[2],0);});

test('V249 starting held scanner stops an existing gesture shot',()=>{const {api,pointer,touch,advance}=boot('cyberpunk',{cpScanToggle:false});api.activate();const scan=api.fakeButton('cp_scan'),pad=()=>api.read().find(Boolean);touch('touchstart',370,140,1);advance(30);touch('touchend',370,140,1);advance(80);touch('touchstart',370,140,2);assert.ok(pad().buttons[7].pressed);pointer('pointerdown',380,200,9,scan);assert.ok(pad().buttons[4].pressed&&!pad().buttons[7].pressed);touch('touchend',370,140,2);pointer('pointerup',380,200,9,scan);});

test('V250 hold-mode aim and scanner expose pressed state on press and release',()=>{for(const [id,key] of [['cp_aim','cpAimToggle'],['cp_scan','cpScanToggle']]){const {api,pointer}=boot('cyberpunk',{[key]:false});api.activate();const e=api.fakeButton(id);pointer('pointerdown',380,200,1,e);assert.equal(e.getAttribute('aria-pressed'),'true');pointer('pointercancel',380,200,1,e);assert.equal(e.getAttribute('aria-pressed'),'false');}});

test('V252 increasing movement stick travel reduces same-distance axis strength',()=>{const sample=travel=>{const {api,touch}=boot('cyberpunk',{moveTravel:travel});api.activate();api.fakeStick();touch('touchstart',100,230,1);touch('touchmove',110,230,1);return api.read().find(Boolean).axes[0];};assert.ok(sample(.22)>sample(.55));});

test('V253 Cyberpunk radial selection honors user-defined travel',()=>{const sample=travel=>{const {api,pointer}=boot('cyberpunk',{cpRadialTravel:travel});api.activate();api.setContext('radial');const e=api.fakeButton('cp_weapon');pointer('pointerdown',380,200,1,e);pointer('pointermove',410,200,1,e);return api.read().find(Boolean).axes[2];};assert.ok(sample(40)>sample(100));});

test('V254 gameplay output remains neutral while layout editing',()=>{const {api}=boot();api.activate();api.btn(5,1);api.setAxis(.7);api.setEditing(true);const p=api.read().find(Boolean);assert.deepEqual(plain(p.axes),[0,0,0,0]);assert.ok(p.buttons.every(b=>b.value===0));});

test('V255 exposed steering response range matches actual clamping',()=>{assert.ok(source.includes("slider('Steering response','cpSteering',1,2.5,.05,drive)"));assert.ok(source.includes("wowNum('cpSteering',2.40,1,2.5)"));});

test('V257 camera ownership can transfer to a held aim button after a screen swipe ends',()=>{const {api,pointer,touch,advance}=boot('cyberpunk',{cpAimToggle:false});api.activate();const aim=api.fakeButton('cp_aim'),pad=()=>api.read().find(Boolean);touch('touchstart',340,130,1);advance(20);touch('touchmove',380,140,1);pointer('pointerdown',380,200,9,aim);touch('touchend',380,140,1);advance(30);pointer('pointermove',420,210,9,aim);assert.notEqual(pad().axes[2],0);pointer('pointerup',420,210,9,aim);assert.equal(pad().axes[2],0);});

test('V258 malformed touchmove cannot claim the camera or create an axis signal',()=>{const {api,touch,advance}=boot('cyberpunk');api.activate();touch('touchstart',370,140,1);advance(30);touch('touchmove',NaN,150,1);assert.equal(api.cameraClaimed,false);assert.equal(api.read().find(Boolean).axes[2],0);touch('touchmove',400,150,1);assert.ok(api.cameraClaimed);});

test('V259 malformed button drag cannot steal a subsequent free-thumb camera',()=>{const {api,pointer,touch,advance}=boot('cyberpunk',{cpAimToggle:false});api.activate();const e=api.fakeButton('cp_aim');pointer('pointerdown',380,200,9,e);pointer('pointermove',NaN,210,9,e);touch('touchstart',350,130,1);advance(20);touch('touchmove',400,140,1);assert.notEqual(api.read().find(Boolean).axes[2],0);});

test('V260 missing changed-touch entries cannot crash input sampling',()=>{const {api}=boot();const valid={identifier:3,clientX:10,clientY:20};assert.equal(api.latestChangedTouch({changedTouches:[valid,null]},3),valid);});

test('V261 invalid inventory origin never buffers native mouse events',()=>{const {api}=boot();let now=0;const b=api.createWowHoldBridge(()=>now,()=>true,()=>{},()=>1,()=>{});const dc={};b.begin(1,NaN,50,{left:0,top:0,width:100,height:100});now=30;const feed=p=>b.observe(dc,api.identifyInputFrame(p),p,()=>{});feed(testInputFrame('absolute'));assert.equal(feed(testInputFrame('down')),false);});

test('V262 invalid touch move cannot later produce an inventory right click',()=>{const {api}=boot();let now=0;const b=api.createWowHoldBridge(()=>now,()=>true,()=>{},()=>1,()=>{});const dc={};const feed=p=>b.observe(dc,api.identifyInputFrame(p),p,()=>{});b.begin(1,80,50,{left:0,top:0,width:100,height:100});now=30;feed(testInputFrame('absolute'));feed(testInputFrame('down'));b.move(1,NaN,50);now=800;b.end(1,80,50);assert.equal(feed(testInputFrame('up')),false);});

test('V263 stale non-release packet cannot restore an orphaned mouse down',()=>{const {api}=boot();let now=0;const sent=[],dc={};const b=api.createWowHoldBridge(()=>now,()=>true,()=>{},()=>1,()=>{});const feed=p=>b.observe(dc,api.identifyInputFrame(p),p,q=>sent.push(q));b.begin(1,80,50,{left:0,top:0,width:100,height:100});now=30;feed(testInputFrame('absolute'));feed(testInputFrame('down'));now=700;b.end(1,80,50);now=1001;feed(testInputFrame('absolute'));assert.equal(sent.length,0);});

test('V264 reused screen touch identifier remains native after controls are hidden',()=>{const {api,touch}=boot('cyberpunk');api.activate();assert.ok(touch('touchstart',370,140,3).prevented);api.reset();api.setVisible(false);const a=touch('touchstart',370,140,3),b=touch('touchend',370,140,3);assert.ok(!a.prevented&&!b.prevented);});

test('V265 new pointer in native mode cannot inherit previous screen capture',()=>{const {api,pointer,target}=boot('cyberpunk');api.activate();assert.ok(pointer('pointerdown',370,140,3,target).prevented);api.reset();api.setVisible(false);pointer('pointerdown',370,140,3,target);assert.ok(!pointer('pointerup',370,140,3,target).prevented);});

test('V266 stick capture cleanup includes lostpointercapture',()=>{assert.ok(source.includes("for(const type of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture']) window.addEventListener"));assert.ok(source.includes("type==='lostpointercapture'){ownedStickPointers.delete"));});

test('V267 native pause clears held movement while preserving menu press',()=>{const {api,touch,pointer}=boot('cyberpunk');api.activate();api.fakeStick();const menu=api.fakeButton('cp_menu');touch('touchstart',100,220,1);touch('touchmove',140,220,1);assert.notEqual(api.read().find(Boolean).axes[0],0);pointer('pointerdown',380,210,12,menu);assert.equal(api.read().find(Boolean).axes[0],0);assert.equal(api.read().find(Boolean).buttons[9].value,1);});

test('V268 manual sprint preference disables automatic edge sprint',()=>{const {api,touch,pointer}=boot('cyberpunk',{cpSprintBoundary:false});api.activate();api.fakeStick();touch('touchstart',100,220,1);touch('touchmove',100,80,1);assert.equal(api.read().find(Boolean).buttons[10].value,0);const sprint=api.fakeButton('cp_sprint');pointer('pointerdown',380,210,12,sprint);assert.equal(api.read().find(Boolean).buttons[10].value,1);});

test('V277 mirrored WoW editor stores canonical positions and leaves other profiles alone',()=>{const {api}=boot('wow',{leftHanded:true});assert.equal(typeof api.displayPosition,'function');assert.deepEqual(plain(api.displayPosition('jump',80,70)),[20,70]);assert.ok(api.setIndividualPosition('jump',28,69));assert.deepEqual(plain(api.settings.positions.jump),[72,69]);assert.deepEqual(plain(api.displayPosition('jump',80,70)),[28,69]);const cp=boot('cyberpunk',{leftHanded:true}).api;assert.deepEqual(plain(cp.displayPosition('cp_use',80,70)),[80,70]);});

test('V278 malformed movement sample cannot corrupt live stick output',()=>{const {api,touch}=boot('cyberpunk');api.activate();api.fakeStick();touch('touchstart',100,220,1);touch('touchmove',110,220,1);const old=api.read().find(Boolean).axes[0];assert.notEqual(old,0);touch('touchmove',NaN,220,1);assert.equal(api.read().find(Boolean).axes[0],old);touch('touchmove',120,220,1);assert.ok(api.read().find(Boolean).axes[0]>=old);});

test('V281 slider values are displayed and synchronized on profile change',()=>{assert.match(source,/const sliderReadouts=new Map\(\)/);assert.match(source,/readout.textContent=i.value/);assert.match(source,/for\(const refresh of sliderReadouts.values\(\)\)refresh\(\)/);});

test('V284 malformed geometry is skipped rather than producing false overlaps',()=>{const {api}=boot();const rows=[{id:'a',x:20,y:20,w:30,h:30},{id:'invalid',x:20,y:20,w:Infinity,h:30},{id:'b',x:25,y:20,w:20,h:20}];assert.deepEqual(plain(api.controlOverlaps(rows)),[['a','b']]);});

test('V187A exact essential WoW set ignores previously saved extra-controller preferences',()=>{const {api}=boot('wow',{wowTargetControls:true,wowAbilityModifiers:true,wowModifierToggle:true});api.setExtras(true);assert.deepEqual(plain(api.activeConfig().map(x=>x[0])),['move','look','jump','interact']);});
test('V187B no full Xbox controller, shortcut panel or extra toolbar controls in any profile',()=>{for(const p of names){const {api}=boot(p);api.activate();api.setExtras(true);assert.ok(api.activeConfig().every(c=>!/^mn_|^menu_|^wow_(friend|enemy|mod)/.test(c[0])));api.setMenu('inventory');assert.equal(api.activeConfig().length,0);}assert.ok(!source.includes('const menuButton='));assert.ok(!source.includes('const extraButton='));assert.ok(!source.includes('const contextButton='));assert.ok(!source.includes('const compactButton='));});
test('V187C essential driving profile retains steering pedals handbrake exit and camera',()=>{const {api}=boot('cyberdrive');const ids=api.activeConfig().map(c=>c[0]);assert.deepEqual(plain(ids),['move','look','cd_combined','cd_handbrake','cd_exit','cd_view','cd_menu','cd_camera']);assert.ok(!ids.includes('cd_horn')&&!ids.includes('cd_radio'));});
test('V187D essential Cyberpunk retains combat and menus, excludes generic D-pad extras',()=>{const {api}=boot('cyberpunk');const ids=api.activeConfig().map(c=>c[0]);assert.ok(['cp_aim','cp_jump','cp_use','cp_dash','cp_crouch','cp_sprint','cp_scan','cp_gadget','cp_weapon','cp_heal','cp_menu','cp_view'].every(x=>ids.includes(x)));assert.ok(!ids.some(x=>['cp_up','cp_down','cp_left','cp_right'].includes(x)));});
test('V187E native mouse mode passes tap and drag events and leaves gamepad neutral in all profiles',()=>{for(const p of names){const {api,touch,pointer,target,advance}=boot(p);api.activate();api.btn(7,1);api.setAxis(.5);api.setVisible(false);assert.ok(api.nativeSurfaceMode());for(const [type,x,y] of [['pointerdown',260,120],['pointermove',295,128],['pointerup',295,128]]){const e=pointer(type,x,y,1,target);assert.ok(!e.prevented&&!e.stopped);}for(const [type,x,y] of [['touchstart',260,120],['touchmove',295,128],['touchend',295,128]]){const e=touch(type,x,y,1);assert.ok(!e.prevented&&!e.stopped);advance(20);}assert.deepEqual(plain(api.read().find(Boolean).axes),[0,0,0,0]);assert.ok(api.read().find(Boolean).buttons.every(b=>!b.pressed));assert.equal(api.wowHoldEligible(),p==='wow'||p==='wowretail');}});
test('V187F ordinary WoW tap drift within eight pixels is not converted to camera',()=>{const {api,touch,advance}=boot('wow');api.activate();touch('touchstart',250,140,1);advance(40);const e=touch('touchmove',256,143,1);assert.ok(!e.prevented&&!e.stopped);assert.equal(api.cameraClaimed,false);assert.deepEqual(plain(api.read().find(Boolean).axes),[0,0,0,0]);assert.ok(!touch('touchend',256,143,1).prevented);});
test('V187G deliberate WoW swipe still turns camera and stops on release',()=>{const {api,touch,advance}=boot('wow',{cameraMode:'screen',wowNativeLeftDrag190:true});api.activate();touch('touchstart',250,140,1);advance(40);touch('touchmove',267,142,1);assert.ok(api.cameraClaimed);assert.notEqual(api.read().find(Boolean).axes[2],0);touch('touchend',267,142,1);assert.equal(api.read().find(Boolean).axes[2],0);});
test('V187H mouse-tap tolerance remains independently configurable',()=>{const {api,touch,advance}=boot('wow',{wowMouseSlop:14,cameraMode:'screen',wowNativeLeftDrag190:true});api.activate();touch('touchstart',250,140,1);advance(40);touch('touchmove',261,140,1);assert.equal(api.cameraClaimed,false);touch('touchmove',266,140,1);assert.ok(api.cameraClaimed);});
test('V187I weapon wheel is directly accessible without a context toolbar',()=>{const {api,pointer,advance}=boot('cyberpunk');api.activate();const e=api.fakeButton('cp_weapon'),pad=()=>api.read().find(Boolean);pointer('pointerdown',380,210,1,e);advance(220);pointer('pointermove',445,210,1,e);assert.equal(pad().axes[2],1);pointer('pointerup',445,210,1,e);assert.equal(pad().axes[2],0);assert.ok(!pad().buttons[3].pressed);});
test('V187J mouse transport rejects a near but mismatched native absolute position',()=>{const {api}=boot();let now=0;const b=api.createWowHoldBridge(()=>now,()=>true,()=>{},()=>1,()=>{}),dc={};b.begin(1,62,50,{left:0,top:0,width:100,height:100});now=25;b.observe(dc,api.identifyInputFrame(testInputFrame('absolute')),testInputFrame('absolute'),()=>{});assert.equal(b.observe(dc,api.identifyInputFrame(testInputFrame('down')),testInputFrame('down'),()=>{}),false);});
test('V187K native mouse hold remains available when overlay hidden, but not during layout editing',()=>{const {api}=boot();api.activate();api.setVisible(false);assert.ok(api.wowHoldEligible());api.setEditing(true);assert.equal(api.wowHoldEligible(),false);});
test('V187L no Xbox prompt labels are rendered and toolbar describes native touch',()=>{assert.ok(!source.includes("const tag=make('span','promptLabel',promptLabels[code])"));assert.ok(source.includes("visible?'Native mouse / touch mode':'Resume gameplay controls'"));assert.ok(source.includes("bar.append(power,eye,vehicleButton,pip,gear)"));});
test('V187M native inventory hold timeout cannot emit an unmatched mouse down',()=>{const {api,advance}=boot();let now=0;const sent=[],dc={};const b=api.createWowHoldBridge(()=>now,()=>true,()=>{});const feed=p=>b.observe(dc,api.identifyInputFrame(p),p,q=>sent.push(q));b.begin(1,80,50,{left:0,top:0,width:100,height:100});now=20;feed(testInputFrame('absolute'));assert.ok(feed(testInputFrame('down')));now=5400;advance(5400);assert.equal(sent.length,0);});

test('V189 real touch listener route handles native up before touchend in default WoW gameplay',()=>{
 const {api,touch,advance}=boot();api.activate();const dc={},sent=[];
 const feed=b=>{if(!api.wowHoldBridge.observe(dc,api.identifyInputFrame(b),b,p=>sent.push(p)))sent.push(b);};
 touch('touchstart',400,150,1,null,true);advance(20);feed(testInputFrame('absolute'));feed(testInputFrame('down'));advance(20);feed(testInputFrame('up'));
 assert.equal(sent.length,1);advance(700);assert.ok(!touch('touchend',400,150,1,null,true).prevented);
 assert.equal(sent.length,2);assert.equal(api.identifyInputFrame(sent[1]).button,3);advance(100);
 assert.deepEqual(plain(sent.slice(1).map(p=>api.identifyInputFrame(p).button)),[3,3]);
 assert.deepEqual(plain(sent.map(p=>api.identifyInputFrame(p).kind)),['mouse-absolute','mouse-down','mouse-up']);
 const d=new DataView(sent[1].buffer,sent[1].byteOffset,sent[1].byteLength),u=new DataView(sent[2].buffer,sent[2].byteOffset,sent[2].byteLength);assert.ok(d.getBigUint64(1,false)>0n);assert.ok(u.getBigUint64(1,false)>d.getBigUint64(1,false));
});
test('V189 early complete click pair on short touch restores ordinary left click',()=>{
 const {api,touch,advance}=boot();api.activate();const dc={},sent=[];const feed=b=>{if(!api.wowHoldBridge.observe(dc,api.identifyInputFrame(b),b,p=>sent.push(p)))sent.push(b);};
 touch('touchstart',400,150,1,null,true);advance(10);feed(testInputFrame('absolute'));feed(testInputFrame('down'));feed(testInputFrame('up'));advance(80);touch('touchend',400,150,1,null,true);
 assert.deepEqual(plain(sent.slice(1).map(p=>api.identifyInputFrame(p).button)),[1,1]);advance(1000);assert.equal(sent.length,3);
});
test('V189 canceled early complete pair cannot emit right click',()=>{
 const {api,touch,advance}=boot();api.activate();const dc={},sent=[];const feed=b=>{if(!api.wowHoldBridge.observe(dc,api.identifyInputFrame(b),b,p=>sent.push(p)))sent.push(b);};
 touch('touchstart',400,150,1,null,true);advance(10);feed(testInputFrame('absolute'));feed(testInputFrame('down'));feed(testInputFrame('up'));advance(800);touch('touchcancel',400,150,1,null,true);advance(1000);assert.equal(sent.length,1);
});
test('V189 verified early click restores both left events if the finger drags',()=>{
 const {api,advance}=boot();let now=0;const dc={},sent=[];const b=api.createWowHoldBridge(()=>now,()=>true,()=>{});const feed=p=>{if(!b.observe(dc,api.identifyInputFrame(p),p,q=>sent.push(q)))sent.push(p);};
 b.begin(1,80,50,{left:0,top:0,width:100,height:100});now=20;feed(testInputFrame('absolute'));feed(testInputFrame('down'));feed(testInputFrame('up'));now=80;b.move(1,99,50);b.end(1,99,50);advance(1000);
 assert.deepEqual(plain(sent.slice(1).map(p=>api.identifyInputFrame(p).button)),[1,1]);
});
test('V189 no verified native mouse packet means no invented right click',()=>{
 const {api,touch,advance,mouseEvents}=boot();api.activate();touch('touchstart',400,150,1,null,true);advance(800);touch('touchend',400,150,1,null,true);advance(400);assert.equal(mouseEvents.length,0);
});

test('V190 Forever defaults to native left-drag while retaining gameplay overlay and right hold',()=>{
 const {api,touch,pointer,target,advance}=boot();api.activate();assert.equal(api.settings.cameraMode,'native');assert.ok(api.wowHoldEligible());assert.ok(api.canControl());assert.equal(api.screenActive(),false);assert.equal(api.nativeSurfaceMode(),false);
 for(const [type,x,y] of [['pointerdown',250,130],['pointermove',295,150],['pointerup',295,150]]){const e=pointer(type,x,y,1,target);assert.ok(!e.prevented&&!e.stopped);}
 for(const [type,x,y] of [['touchstart',250,130],['touchmove',295,150],['touchend',295,150]]){const e=touch(type,x,y,1,null,true);assert.ok(!e.prevented&&!e.stopped);advance(40);}
 assert.equal(api.cameraClaimed,false);assert.deepEqual(plain(api.read().find(Boolean).axes),[0,0,0,0]);const e=api.fakeButton('jump');pointer('pointerdown',380,200,9,e);assert.ok(api.read().find(Boolean).buttons[0].pressed);pointer('pointerup',380,200,9,e);assert.ok(!api.read().find(Boolean).buttons[0].pressed);
});
test('V190 one-time migration preserves layout calibration and explicit camera choices',()=>{
 const old=boot('wow',{cameraMode:'screen',swipeGain:3,positions:{jump:[80,70]}}).api.settings;assert.equal(old.cameraMode,'native');assert.equal(old.swipeGain,3);assert.deepEqual(plain(old.positions.jump),[80,70]);assert.equal(boot('wow',{cameraMode:'screen',wowNativeLeftDrag190:true}).api.settings.cameraMode,'screen');for(const mode of ['swipe','joystick','native'])assert.equal(boot('wow',{cameraMode:mode}).api.settings.cameraMode,mode);assert.equal(boot('cyberpunk').api.settings.cameraMode,'screen');
});
test('V190 trusted drag restores buffered native left down before movement and native up on release',()=>{
 const {api,touch,advance}=boot();api.activate();const dc={},sent=[];const feed=p=>{if(!api.wowHoldBridge.observe(dc,api.identifyInputFrame(p),p,q=>sent.push(q)))sent.push(p);};
 touch('touchstart',400,150,1,null,true);advance(20);feed(testInputFrame('absolute'));feed(testInputFrame('down'));assert.equal(sent.length,1);advance(50);assert.ok(!touch('touchmove',425,150,1,null,true).prevented);assert.equal(api.identifyInputFrame(sent[1]).button,1);feed(testInputFrame('absolute'));advance(200);touch('touchend',425,150,1,null,true);feed(testInputFrame('up'));assert.deepEqual(plain(sent.map(p=>api.identifyInputFrame(p).kind)),['mouse-absolute','mouse-down','mouse-absolute','mouse-up']);assert.equal(api.identifyInputFrame(sent[3]).button,1);
});
test('V190 early complete native pair keeps left down held during drag until finger release',()=>{
 const {api,touch,advance}=boot();api.activate();const dc={},sent=[];const feed=p=>{if(!api.wowHoldBridge.observe(dc,api.identifyInputFrame(p),p,q=>sent.push(q)))sent.push(p);};
 touch('touchstart',400,150,1,null,true);advance(20);feed(testInputFrame('absolute'));feed(testInputFrame('down'));feed(testInputFrame('up'));advance(750);assert.ok(!touch('touchmove',425,150,1,null,true).prevented);assert.equal(sent.length,2);assert.equal(api.identifyInputFrame(sent[1]).button,1);feed(testInputFrame('absolute'));advance(200);assert.equal(sent.length,3);touch('touchend',425,150,1,null,true);assert.deepEqual(plain(sent.map(p=>api.identifyInputFrame(p).kind)),['mouse-absolute','mouse-down','mouse-absolute','mouse-up']);assert.equal(api.identifyInputFrame(sent[3]).button,1);advance(31000);assert.equal(sent.length,4);
});
test('V190 cancel or reset releases a restored left drag exactly once',()=>{
 for(const why of ['touchcancel','reset']){const {api,touch,advance}=boot();api.activate();const dc={},sent=[];const feed=p=>{if(!api.wowHoldBridge.observe(dc,api.identifyInputFrame(p),p,q=>sent.push(q)))sent.push(p);};touch('touchstart',400,150,1,null,true);advance(20);feed(testInputFrame('absolute'));feed(testInputFrame('down'));feed(testInputFrame('up'));advance(80);touch('touchmove',430,150,1,null,true);assert.equal(sent.length,2);if(why==='reset')api.reset();else touch('touchcancel',430,150,1,null,true);assert.deepEqual(plain(sent.slice(1).map(p=>api.identifyInputFrame(p).button)),[1,1]);advance(31000);assert.equal(sent.length,3);}
});

test('V190 optional screen-swipe camera also releases a restored left drag on touchend',()=>{
 const {api,touch,advance}=boot('wow',{cameraMode:'screen',wowNativeLeftDrag190:true});api.activate();const dc={},sent=[];const feed=p=>{if(!api.wowHoldBridge.observe(dc,api.identifyInputFrame(p),p,q=>sent.push(q)))sent.push(p);};
 touch('touchstart',400,150,1,null,true);advance(20);feed(testInputFrame('absolute'));feed(testInputFrame('down'));feed(testInputFrame('up'));advance(80);touch('touchmove',425,150,1,null,true);assert.ok(api.cameraClaimed);assert.equal(sent.length,2);
 touch('touchend',425,150,1,null,true);assert.equal(api.cameraClaimed,false);assert.deepEqual(plain(sent.slice(1).map(p=>api.identifyInputFrame(p).button)),[1,1]);advance(31000);assert.equal(sent.length,3);
});

test('V191 Retail uses separate WoW settings, native drag and essential overlay',()=>{const {api,storage}=boot('wowretail',{positions:{jump:[82,71]},wowHoldMs:700});api.activate();assert.ok(api.isWoW());assert.ok(api.fixedProfile());assert.equal(api.profileStore('wowretail'),'cloud-touch-settings-v110-wowretail');assert.equal(api.settings.cameraMode,'native');assert.ok(api.wowHoldEligible());assert.deepEqual(plain(api.settings.positions.jump),[82,71]);assert.equal(api.settings.wowHoldMs,700);assert.deepEqual(plain(api.configs.wowretail),plain(api.configs.wow.filter(row=>row[1]!=='act')));assert.notEqual(api.configs.wowretail,api.configs.wow);assert.deepEqual(JSON.parse(storage.get(keys[0])).positions.move,[10,75]);});

test('V195 toolbar defaults collapsed, can expand and collapse, and preserves Finish editing access',()=>{const {api}=boot();const classes=new Set(),attrs=new Map();const bar={classList:{toggle:(k,v)=>v?classes.add(k):classes.delete(k)}};const button={dataset:{},getAttribute:k=>attrs.get(k),setAttribute:(k,v)=>attrs.set(k,v)};for(const expanded of [false,true,false]){api.setToolbarExpanded(bar,button,expanded);assert.equal(classes.has('toolbar-collapsed'),!expanded);assert.equal(attrs.get('aria-expanded'),String(expanded));assert.equal(button.dataset.icon,expanded?'up':'down');assert.equal(attrs.get('aria-label'),expanded?'Hide Cloud Touch toolbar':'Show Cloud Touch toolbar');}assert.ok(source.includes('let toolbarExpanded=false;'));assert.ok(source.includes("toolbarExpanded=!toolbarExpanded;syncToolbar();"));assert.ok(source.includes('.runes.toolbar-collapsed>.rune:not(.toolbar-toggle):not(.toolbar-done){display:none!important}'));assert.ok(source.includes("done.classList.add('toolbar-done');done.hidden=true;"));assert.ok(source.includes('bar.append(toolbarToggle);'));assert.ok(source.includes('width:44px!important;height:40px!important;'));});
test('Legacy wheel preference never restores the slide control',()=>{
 for(const p of ['wow','wowretail'])assert.ok(!boot(p,{foreverWheel:true}).api.activeConfig().some(c=>c[0]==='spellwheel'));
});
function guideHarness(profile='wow',data={}){
  const run=boot(profile,data);
  const element=()=>{const events={},classes=new Set();return {style:{setProperty(){}},children:[],insertBefore(a,b){this.children.splice(this.children.indexOf(b),0,a)},append(...args){this.children.push(...args);},addEventListener(k,v){events[k]=v;},setAttribute(){},fire(k='click'){events[k]();},classList:{add(k){classes.add(k);},toggle(k,v){if(v)classes.add(k);else classes.delete(k);},contains(k){return classes.has(k);}}};};
  run.document.createElement=element;
  const host=element(),updates=[];
  const guide=run.api.guideTest(host,x=>updates.push(x));guide.render();
  return {...run,guide,card:host.children[0],updates};
}
test('Forever setup opens, swaps sides, folds, remembers progress and finishes without changing binds',()=>{
 const {guide,card,storage,api}=guideHarness('wow',{wowInteractBinding:'3'});
 assert.equal(card.hidden,true);guide.start.fire();assert.equal(card.hidden,false);
 const [row,select,,,info,,nav]=card.children;
 row.children[0].fire();assert.ok(card.classList.contains('fg-right'));
 row.children[1].fire();assert.equal(select.hidden,true);row.children[1].fire();assert.equal(select.hidden,false);
 nav.children[1].fire();assert.equal(select.value,'1');
 select.value='4';select.fire('change');assert.match(info.textContent,/Interact Y/);
 assert.equal(JSON.parse(storage.get(keys[0])).foreverStep,4);
 row.children[2].fire();assert.equal(card.hidden,true);guide.start.fire();assert.equal(select.value,'4');
 select.value='7';select.fire('change');nav.children[1].fire();assert.equal(card.hidden,true);
 assert.equal(api.settings.foreverStep,0);assert.equal(String(api.settings.wowInteractBinding),'3');
});
test('Forever setup restores positions, sizes and flags after a reload',()=>{
 const old={positions:{move:[21,65],look:[80,53]},controlScales:{jump:.8},foreverWheel:false,leftHanded:true,foreverStep:2};
 const h=guideHarness('wow',old);h.guide.start.fire();const apply=h.card.children[5];
 assert.equal(apply.hidden,false);apply.fire();assert.deepEqual(plain(h.api.settings.positions.jump),[94,77]);
 assert.deepEqual(plain(h.api.settings.positions.look),[80,53]);assert.equal(h.api.settings.leftHanded,false);
 const h2=guideHarness('wow',JSON.parse(h.storage.get(keys[0])));h2.guide.start.fire();const undo=h2.card.children[5];
 assert.equal(undo.textContent,'Undo preset');undo.fire();assert.equal(h2.api.settings.foreverWheel,false);
 assert.deepEqual(plain(h2.api.settings.positions),old.positions);assert.deepEqual(plain(h2.api.settings.controlScales),old.controlScales);
 assert.equal(h2.api.settings.leftHanded,true);assert.equal(h2.api.settings.foreverUndo,undefined);
});
test('Setup stays unavailable outside Forever and during editing',()=>{
 for(const profile of ['wowretail','cyberpunk','cyberdrive']){const h=guideHarness(profile);assert.ok(h.guide.start.hidden);h.guide.start.fire();assert.ok(h.card.hidden);}
 const h=guideHarness();h.api.setEditing(true);h.guide.render();assert.ok(h.guide.start.disabled);h.guide.start.fire();assert.ok(h.card.hidden);
});
function actionHarness(extra={}){
 const h=boot('wow',{ctBar:true,foreverWheel:true,...extra});h.api.activate();
 const events=[];
 h.window.KeyboardEvent=class {constructor(type,init){Object.assign(this,init,{type});}};
 h.document.activeElement={dispatchEvent:e=>events.push([e.type,e.key,e.code,e.keyCode])};
 return {...h,events};
}
test('Keyboard overlay sends one down/up per press, custom key, Esc, cancellation and blur reset',()=>{
 const {api,pointer,events,document}=actionHarness({ctKeys:{1:'Q'}});
 const btn=api.fakeButton('ctslot1'),esc=api.fakeButton('ctesc');
 pointer('pointerdown',380,210,1,btn);pointer('pointerup',380,210,1,btn);
 assert.deepEqual(events,[['keydown','q','KeyQ',81],['keyup','q','KeyQ',81]]);
 pointer('pointerdown',380,210,2,esc);pointer('pointercancel',380,210,2,esc);
 assert.deepEqual(events.slice(-2),[['keydown','Escape','Escape',27],['keyup','Escape','Escape',27]]);
 pointer('pointerdown',380,210,3,btn);api.reset();assert.equal(events.length,6);assert.equal(events[5][0],'keyup');
 document.activeElement.tagName='INPUT';pointer('pointerdown',380,210,4,btn);pointer('pointerup',380,210,4,btn);assert.equal(events.length,6);
});
test('12 gamepad bindings, Menu and reset do not leak keys',()=>{
 const {api,pointer,advance,events}=actionHarness({ctPad:true});
 for(let i=-1;i<12;i++){
  const btn=api.fakeButton(i<0?'ctesc':'ctslot'+i);
  pointer('pointerdown',380,210,i+2,btn);
  const pressed=()=>plain(api.read().find(Boolean).buttons.flatMap((b,j)=>b.pressed?[j]:[]));
  assert.deepEqual(pressed(),i<0?[9]:[...(i<4?[6]:i<8?[7]:[6,7]),[12,15,13,14][i%4]]);
  pointer('pointerup',380,210,i+2,btn);advance(110);assert.deepEqual(pressed(),[]);
 }
 assert.equal(events.length,0);
});
test('Grid stays inside right thumb area and clear of itself in landscape',()=>{
 const {api}=actionHarness();
 for(const [w,h] of [[1376,640],[874,402],[667,320]])for(const n of [3,4,6])for(const s of [.8,1,1.2]){
  api.settings.ctCols=n;api.settings.ctSize=s;
  const boxes=Array.from({length:12},(_,i)=>api.actionBox(i,w,h));
  for(const b of boxes){assert.ok(b.x>=60&&b.x<=89&&b.y>=45&&b.y<=94);}
  for(const [i,b] of boxes.entries())for(const c of boxes.slice(i+1))assert.ok(Math.abs(b.x-c.x)*w/100>=b.size||Math.abs(b.y-c.y)*h/100>=b.size);
 }
});
test('Bar opt-in, custom labels, visibility, key, saved state and layout restore',()=>{
 const {api,storage}=guideHarness('wow',{positions:{jump:[66,60]},foreverWheel:false});
 const editor=api.createActionEditor(()=>{});editor.render();
 const [,button,,quick,,list,fields,more]=editor.host.children;button.fire();
 const opacity=more.children[4].children[1];assert.equal(opacity.value,"72");opacity.value="49";opacity.fire("input");opacity.fire("change");assert.equal(JSON.parse(storage.get(keys[0])).ctOpacity,49);
 assert.ok(api.activeConfig().some(x=>x[0]==='ctesc'));assert.equal(api.settings.ctBar,true);
 const change=(i,v,type='change')=>{const input=fields.children[i].children[0];input.value=v;input.fire(type);};
 quick.children[0].fire();list.children[10].fire();assert.equal(fields.hidden,false);assert.equal(api.activeSlots().length,12);change(1,"Z");change(2,"Kick","input");change(3,"2");
 assert.equal(api.slotKey(10),'Z');assert.equal(JSON.parse(storage.get(keys[0])).ctNames[10],'Kick');
 fields.children[4].children[0].fire();assert.equal(api.activeSlots()[9],10);
 quick.children[0].fire();assert.equal(fields.hidden,true);list.children[1].fire();assert.equal(api.activeSlots().length,11);assert.equal(api.slotKey(10),'Z');
 assert.ok(!api.activeConfig().some(c=>c[0]==='ctslot1'));list.children[1].fire();assert.equal(api.activeSlots().length,12);
 button.fire();assert.equal(api.settings.ctBar,false);assert.deepEqual(plain(api.settings.positions.jump),[66,60]);assert.ok(!api.activeConfig().some(x=>x[0]==='ctesc'));
});

test('Circular Warrior bar packs every count, with stable slots, inside the right thumb zone',()=>{
 const {api}=actionHarness();
 for(const [w,h] of [[1376,640],[874,402],[667,320]])for(let n=0;n<=12;n++){
  api.settings.ctHidden=Object.fromEntries(Array.from({length:12},(_,i)=>[i,i>=n]));
  const ids=api.activeSlots();assert.equal(ids.length,n);
  const rows=ids.map(i=>{const b=api.actionBox(i,w,h);return {x:b.x*w/100,y:b.y*h/100,r:b.size/2};});
  for(const [i,b] of rows.entries()){
   assert.ok(b.x-b.r>w*.60&&b.x+b.r<w*.9&&b.y-b.r>h*.36&&b.y+b.r<h*.94);
   for(const c of rows.slice(i+1))assert.ok(Math.hypot(b.x-c.x,b.y-c.y)>=b.r+c.r+3);
  }
 }
});
test('Warrior export applies once, keeps bindings across reflow and leaves Retail alone',()=>{
 const script=source.replace('const warriorPreset = null;', 'const warriorPreset = {revision:1234,cols:0,hidden:[1,3,5]};');
 const original=boot('wow',{ctKeys:{2:'F'}},script);
 const saved=JSON.parse(original.storage.get(keys[0]));
 assert.equal(saved.ctBar,true);assert.equal(original.api.slotKey(2),'F');
 assert.deepEqual(plain(original.api.activeSlots()),[0,2,4,6,7,8,9,10,11]);
 saved.ctHidden={7:true};saved.ctOrder=[8,2];saved.ctCols=3;
 const replay=boot('wow',saved,script);
 assert.equal(replay.api.activeSlots()[0],8);assert.equal(replay.api.slotKey(2),'F');
 assert.equal(replay.api.settings.ctCols,3);assert.equal(replay.api.activeSlots().length,11);
 const retail=boot('wowretail',{},script);assert.ok(!retail.api.settings.ctBar);
 assert.ok(!retail.api.activeConfig().some(row=>row[1]==='act'));
});

test('Forever guide opts into taps above the HUD and fits narrow screens',()=>{
 const css=source.match(/\.forever-guide\{([^}]+)\}/)[1];
 for(const rule of ['pointer-events:auto','position:absolute','max-height:','overflow:auto','safe-area-inset-right','touch-action:pan-y'])assert.ok(css.includes(rule));
 const {guide,card}=guideHarness('wow');guide.start.fire();
 for(let i=0;i<8;i++){
   assert.equal(card.hidden,false);assert.equal(card.children[1].value,String(i));
   card.children[6].children[1].fire();
 }
 assert.equal(card.hidden,true);
});
test('All twelve outline paths match the companion, including when an icon is reassigned',()=>{
 const {api}=guideHarness('wow',{ctArt:{0:3}});
 const editor=api.createActionEditor(()=>{});editor.render();
 const tiles=editor.host.children[5].children;
 assert.equal(tiles[0].innerHTML,tiles[3].innerHTML);
 const paths=tiles.map(t=>t.innerHTML.match(/<path d="([^"]+)"/)[1]);
 assert.equal(new Set(paths).size,11);
 const companion=fs.readFileSync(path.join(__dirname,'../companion/app.mjs'),'utf8');
 const extract=(s,name)=>JSON.parse(s.split('const '+name+'=')[1].split(';')[0]);
 const art=extract(source,'warrior');
 assert.equal(new Set(art.map(a=>a[2])).size,12);
 assert.deepEqual(art,extract(companion,'warArt'));
});

test('All skills stay live, edit taps disable without casting, drag and cancel keep skills',()=>{
 const {api,pointer,events}=actionHarness({ctCols:2});
 const ids=()=>plain(api.activeConfig().map(r=>r[0]));
 assert.equal(ids().filter(id=>id.startsWith('ctslot')).length,12);
 assert.ok(!ids().includes('ctpage'));
 const btn=api.fakeButton('ctslot6');
 pointer('pointerdown',380,210,1,btn);pointer('pointerup',380,210,1,btn);
 assert.deepEqual(events.map(e=>e[1]),['7','7']);
 api.setEditing(true);
 pointer('pointerdown',380,210,2,btn);pointer('pointercancel',380,210,2,btn);
 assert.ok(ids().includes('ctslot6'));
 pointer('pointerdown',380,210,3,btn);pointer('pointermove',412,210,3,btn);pointer('pointerup',412,210,3,btn);
 assert.ok(ids().includes('ctslot6'));
 pointer('pointerdown',380,210,4,btn);pointer('pointerup',380,210,4,btn);
 assert.ok(!ids().includes('ctslot6'));assert.equal(events.length,2);
});

test('Compact clears the screenshot HUD and bottom menus with the Forever v6 layout',()=>{
 const {api}=actionHarness({ctCols:2,positions:{autorun:[56,88],ctesc:[6,12],jump:[94,84],interact:[94,65]}});
 for(const [W,H,inset] of [[1376,640,0],[1432,667,48],[1432,667,0],[1680,720,48]]){
  const scale=1.91,w=(W-2*inset)/scale,h=H/scale;
  const zones=[[42,0,484,248],[W-498,0,W-224,184],[W-214,0,W,202],
    [W/2+44,12,W/2+176,198],[W/2-215,18,W/2-44,104],
    [W/2-177,H/2+42,W/2+177,H/2+159],[W/2-174,H/2+166,W/2+174,H/2+243],
    [W/2-328,H-110,W/2-188,H-66],[W/2-325,H-176,W/2-191,H-120],[0,H-54,W,H],[W-338,H-108,W,H]];
  const check=(id,x,y,d)=>{
   const X=inset+x*w*scale/100,Y=y*H/100,r=d*scale/2;
   for(const [a,b,c,e] of zones)assert.ok(X+r<=a||X-r>=c||Y+r<=b||Y-r>=e,id+' collides at '+W+' with '+[a,b,c,e]);
   zones.push([X-r,Y-r,X+r,Y+r]);
  };
  for(let i=0;i<12;i++){const b=api.actionBox(i,w,h);assert.ok(b.size>=39);check('slot'+i,b.x,b.y,b.size);}
  for(const [id,,,x,y,d] of api.activeConfig())if(['ctesc','autorun','jump','interact'].includes(id))check(id,...api.displayPosition(id,x,y),Math.min(.145*h,d));
 }
});

test('Compact packs every count and emits only SVG on the HUD, including legacy captions',()=>{
 const {api}=actionHarness({ctCols:2,ctCaption:true});
 for(const id of ['ctesc','ctslot0','ctslot11']){
   const b=api.fakeButton(id);
   assert.match(b.innerHTML,/^<svg .*<\/svg>$/);
   assert.doesNotMatch(b.innerHTML,/<text|<b>|<small>/);
 }
 for(let n=1;n<=12;n++){
   api.settings.ctHidden=Object.fromEntries(Array.from({length:12},(_,i)=>[i,i>=n]));
   for(const [w,h] of [[667,320],[750,348],[874,402],[874,375]]){
     const boxes=api.activeSlots().map(i=>api.actionBox(i,w,h));
     for(const [i,a] of boxes.entries()){
       assert.ok(a.size>=37 && a.x-50*a.size/w>=63 && a.y+50*a.size/h<=80);
       for(const b of boxes.slice(i+1))assert.ok(Math.hypot((b.x-a.x)*w/100,(b.y-a.y)*h/100)>=a.size+2);
     }
   }
 }
});

test('Safari PiP checks for a real transition and retries the standard API after a no-op',async()=>{
 const {api,advance}=boot();let calls=[];
 const v={webkitSupportsPresentationMode:()=>true,webkitSetPresentationMode:m=>{calls.push(m);},requestPictureInPicture:async()=>{calls.push('standard');return {width:320};}};
 const result=api.floatGame(v,{});assert.equal(calls.length,1);advance(1801);
 assert.equal(await result,true);assert.deepEqual(calls,['picture-in-picture','standard']);
 delete v.requestPictureInPicture;
 const failed=api.floatGame(v,{});advance(1801);assert.equal(await failed,false);
});
test('Safari mode change is asynchronous and listeners are removed',async()=>{
 const {api}=boot(),events=new Map();
 const v={webkitSetPresentationMode(){},addEventListener:(k,f)=>events.set(k,f),removeEventListener:k=>events.delete(k)};
 const result=api.floatGame(v,{});v.webkitPresentationMode='picture-in-picture';events.get('webkitpresentationmodechanged')();
 assert.equal(await result,true);assert.equal(events.size,0);
});
test('PiP restores player preferences after rejection and respects document restrictions',async()=>{
 const {api}=boot();let calls=0;
 const v={requestPictureInPicture:async()=>{calls++;throw Error('blocked')}};
 assert.equal(await api.floatGame(v,{}),false);
 assert.equal(await api.floatGame(v,{pictureInPictureEnabled:false}),false);
 v.disablePictureInPicture=true;assert.equal(await api.floatGame(v,{}),false);assert.equal(calls,2);assert.equal(v.disablePictureInPicture,true);
});
test('PiP detects normal video, favors live streams and excludes paused and tiny clips',()=>{
 const {api}=boot(),url={isConnected:true,clientWidth:500,clientHeight:300,currentSrc:'blob:game',readyState:3};
 const live={...url,clientWidth:420,srcObject:{active:true,getVideoTracks:()=>[{readyState:'live'}]}};
 const doc={querySelectorAll:()=>[url,live]};
 assert.equal(api.playingGame(doc),live);live.paused=true;assert.equal(api.playingGame(doc),url);
 url.clientWidth=25;assert.equal(api.playingGame(doc),undefined);
});
test('Canvas PiP only releases the temporary track on close, timeout or failure',async()=>{
 for(const mode of ['close','timeout','fail']){
  const {api,advance}=boot();let stopped=0,ready=0,failed=0;const events={};
  const track={stop:()=>stopped++,addEventListener(){}};
  const canvas={captureStream:()=>({getTracks:()=>[track],getVideoTracks:()=>[track]})};
  api.document.createElement=()=>({style:{},addEventListener:(k,f)=>events[k]=f,remove(){},play:async()=>{if(mode==='fail')throw Error()}});
  const p=api.canvasPlayer(canvas,{append(){}},()=>ready++,()=>failed++);
  await Promise.resolve();assert.equal(failed,Number(mode==='fail'));assert.equal(ready,1-failed);
  if(mode==='close'){p.video.webkitPresentationMode='picture-in-picture';advance(15000);assert.equal(stopped,0);events.leavepictureinpicture();}
  else advance(15000);
  assert.equal(p.active,false);p.close();assert.equal(stopped,1);
 }
});
test('Return only tries the original paused live stream',()=>{
 const {api}=boot(),stream={active:true,getVideoTracks:()=>[{readyState:'live'}]};
 const video={isConnected:true,paused:true,srcObject:stream},last={stream,video};
 assert.ok(api.canReplay(last));
 for(const change of [{ended:true},{paused:false},{isConnected:false},{srcObject:{...stream}}])
   assert.equal(api.canReplay({stream,video:{...video,...change}}),false);
 stream.active=false;assert.equal(api.canReplay(last),false);
});

function mountedOverlay(extra={},script=source){
 const h=boot('wow',{cameraMode:'native',wowHoldEnabled:true,ctBar:true,...extra},script),{api}=h;
 const d=api.document;d.body=d.createElement('body');api.mount();
 const root=d.body.children[0].shadowRoot;
 function find(e,match){if(match(e))return e;for(const c of e.children||[]){const r=find(c,match);if(r)return r;}}
 const byLabel=name=>find(root,e=>e.getAttribute?.('aria-label')===name);
 const group=name=>find(root,e=>e.textContent===name).parentElement;
 function fire(e,type){for(const fn of e.events[type])fn({preventDefault(){}});}
 assert.ok(byLabel('Native mouse / touch mode'));
 fire(byLabel('Touch settings'),'click');
 return {...h,byLabel,group,fire};
}
test('Mounted overlay switches between all profiles and hides irrelevant tuning',()=>{
 const {api,byLabel,group,fire}=mountedOverlay(),profile=byLabel('Game / control profile');
 for(const game of ['wow','cyberpunk','cyberdrive','wowretail','wow']){
  profile.value=game;fire(profile,'change');assert.equal(api.profile,game);
  assert.equal(group('WoW controls').hidden,!game.startsWith('wow'));
  assert.equal(group('On foot').hidden,game!=='cyberpunk');
  assert.equal(group('Driving').hidden,game!=='cyberdrive');
  assert.equal(byLabel('Camera mode').parentElement.hidden,!game.startsWith('wow'));
  for(const name of ['Control size','Control opacity','Move controls','Reset control positions','Picture in Picture'])assert.ok(byLabel(name),name);
 }
 assert.equal(byLabel('Camera sensitivity').parentElement.hidden,true);
 const cam=byLabel('Camera mode');cam.value='screen';fire(cam,'change');
 assert.equal(byLabel('Camera sensitivity').parentElement.hidden,false);
 assert.equal(byLabel('Inventory hold (ms)').min,450);
 assert.equal(byLabel('Inventory hold (ms)').max,1000);
 assert.ok(byLabel('Interact controller button'));
});
test('PiP finds video in a player component before using its canvas',()=>{
 const {api}=boot(),canvas={clientWidth:500,clientHeight:300},video={...canvas,isConnected:true,currentSrc:'blob:game',readyState:3};
 const shadowRoot={querySelectorAll:q=>q==='video'?[video]:[]};
 api.document.querySelectorAll=q=>q==='*'?[{shadowRoot}]:q==='canvas'?[canvas]:[];
 assert.equal(api.gameSurface().video,video);
 video.paused=true;assert.equal(api.gameSurface().canvas,canvas);
});
test('Toolbar immediately requests PiP even with the GFN video preference set',()=>{
 const {api,byLabel,fire}=mountedOverlay();let called=0;
 const v={clientWidth:500,clientHeight:300,isConnected:true,currentSrc:'blob:game',readyState:3,disablePictureInPicture:true,webkitSetPresentationMode(m){if(this.disablePictureInPicture)throw Error();called++;this.webkitPresentationMode=m;}};
 api.document.querySelectorAll=q=>q==='video'?[v]:[];
 fire(byLabel('Close settings'),'click');
 fire(byLabel('Picture in Picture'),'click');
 assert.equal(called,1);
});

test('PiP restores the original player attribute only after Safari exits',async()=>{
 const {api}=boot(),events=new Map();
 const v={disablePictureInPicture:true,getAttribute:()=> 'true',setAttribute(k,val){this.saved=[k,val];this.disablePictureInPicture=true;},
  addEventListener:(k,f)=>events.set(k,f),removeEventListener:k=>events.delete(k),
  webkitSupportsPresentationMode(){return !this.disablePictureInPicture;},
  webkitSetPresentationMode(mode){this.webkitPresentationMode=mode;}};
 assert.equal(await api.floatGame(v,{}),true);assert.equal(v.disablePictureInPicture,false);
 v.webkitPresentationMode='inline';events.get('webkitpresentationmodechanged')();
 assert.deepEqual(v.saved,['disablepictureinpicture','true']);assert.equal(events.size,0);
});
test('Standard PiP request restores the preference on close',async()=>{
 const {api}=boot(),events=new Map();
 const v={disablePictureInPicture:true,addEventListener:(k,f)=>events.set(k,f),removeEventListener:k=>events.delete(k),
  requestPictureInPicture:async function(){assert.equal(this.disablePictureInPicture,false);return {width:320};}};
 assert.equal(await api.floatGame(v,{}),true);events.get('leavepictureinpicture')();
 assert.equal(v.disablePictureInPicture,true);assert.equal(events.size,0);
});
test('Page-level PiP denial leaves the video untouched and calls neither API',async()=>{
 const {api}=boot(),result={};let calls=0;
 const v={get disablePictureInPicture(){return true;},set disablePictureInPicture(x){calls++;},
 webkitSetPresentationMode(){calls++;},requestPictureInPicture(){calls++;}};
 assert.equal(await api.floatGame(v,{pictureInPictureEnabled:false},false,result),false);
 assert.equal(calls,0);assert.equal(result.reason,'SecurityError');
});

test('EUI controls retain Esc, movement and the saved spell layout without duplicate actions',()=>{
 const script=source.replace('const warriorPreset = null;', 'const warriorPreset = {revision:444,native:true};');
 const {api,storage}=boot('wow',{wowHoldEnabled:false,ctBar:true,ctKeys:{2:'F'},ctHidden:{1:true},ctOrder:[2,0],positions:{ctslot2:[77,71]}},script);
 const saved=JSON.parse(storage.get(keys[0])),ids=api.activeConfig().map(r=>r[0]);
 for(const id of ['move','jump','interact','ctesc'])assert.ok(ids.includes(id),id);
 assert.equal(ids.some(id=>id.startsWith('ctslot')),false);
 assert.equal(saved.ctNative,true);assert.equal(saved.wowHoldEnabled,true);
 const h=guideHarness('wow',saved),editor=h.api.createActionEditor(()=>{});editor.render();
 const swap=editor.host.children[2];assert.equal(swap.textContent,'Use Cloud Touch spells');
 swap.fire();
 const reloaded=boot('wow',JSON.parse(h.storage.get(keys[0])),script).api;
 assert.equal(reloaded.settings.ctNative,false);
 assert.equal(reloaded.activeSlots()[0],2);assert.equal(reloaded.slotKey(2),'F');
 assert.deepEqual(plain(reloaded.settings.positions.ctslot2),[77,71]);
 assert.equal(reloaded.activeConfig().filter(c=>c[0].startsWith('ctslot')).length,11);
});
test('EUI right-thumb grid clears central frames, quests, bottom menus and right controls',()=>{
 for(const [w,h,inset] of [[1360,640,48],[1376,640,0],[1432,667,48],[1680,720,48]]){
  const x=w/2+344,y=h-248,width=4*(62+10)+3*4,height=3*(62+10)+2*4;
  assert.ok(x-width/2>w/2+177);
  assert.ok(y-height/2>202);
  assert.ok(y+height/2<h-108);
  assert.ok(x+width/2<inset+(w-2*inset)*.94-48);
 }
});
test('Right-thumb keeps the central view clear with all lower frames visible',()=>{
 for(const [w,h] of [[1360,640],[1376,640],[1432,667],[1680,720]]){
  const boxes=[];
  function place(name,x,y,width,height){
   const a=x-width/2,b=x+width/2,c=y-height/2,d=y+height/2;
   assert.ok(c>=0&&d<=h&&a>=-w/2&&b<=w/2,name);
   for(const [id,l,r,low,high] of boxes)assert.ok(a>=r||b<=l||c>=high||d<=low,name+' overlaps '+id);
   boxes.push([name,a,b,c,d]);
  }
  place('center',0,h/2,360,240);
  place('chat',-w/2+268,h-103,344,142);
  place('xp',-w/2+268,h-210,344,12);
  place('meter',-w/2+364,h-256,152,76);
  // EUI adds 8 to each circular icon. Include every row and the toolbar gap.
  place('toolbar',0,h-28,80,56);
  place('debuffs',-116.5,h-100,145,148);
  place('buffs',108.5,h-61,129,98);
  place('Warrior procs',214,22,63,30);
  place('quests',w/2-321,h-97,238,174);
  place('map',w/2-102,h-106,188,188);
  
  place('action',410,118,450,146);
  const scale=Math.min(w/1360,h/640);
  for(const [id,x] of [['bag',-142],['menu',-86]])place(id,x*scale,h/2-280*scale,52*scale,52*scale);
  place('professions',62,40,218,50);
  place('potion',470,341,64,64);place('food',470,265,64,64);
  place('stance',-276,40,160,50);place('pet bar',-254,102,133,52);
  place('focus',-250,151,130,34);
  for(const x of [-94,94]){
   place('health',x,130,166,34);place('secondary',x,166,100,24);
   place('power or cast',x,100,166,17);
  }
  place('swing',-94,86,166,5);
  place('gap below resources',0,81,346,3);
 }
});

test('Right-thumb utilities send single shortcuts and dismiss on selection, outside tap and reset',()=>{
 const {api,window,document,advance,byLabel,fire}=mountedOverlay({ctNative:true});
 const events=[];
 window.KeyboardEvent=class {constructor(type,init){Object.assign(this,init,{type});}};
 document.activeElement={dispatchEvent:e=>events.push([e.type,e.code])};
 const bag=byLabel('Toggle all bags'),menu=byLabel('Micro menu'),shade=byLabel('Inventory bags').parentElement.parentElement;
 assert.equal(bag.hidden,true);
 fire(byLabel('Close settings'),'click');
 if(byLabel('Connect controller'))fire(byLabel('Connect controller'),'click');
 assert.equal(bag.hidden,false);
 for(const [name,key] of Object.entries({'Toggle all bags':'KeyB',Character:'KeyC',Spellbook:'KeyP',Talents:'KeyN','Inventory bags':'KeyB','Quest log':'KeyL','World map':'KeyM',Social:'KeyO','Open game menu':'Escape'})){
  if(name!=='Toggle all bags'){fire(menu,'click');assert.equal(shade.hidden,false);}
  assert.ok(byLabel(name).events.click,name);fire(byLabel(name),'click');advance(90);
  assert.deepEqual(events.splice(0),[['keydown',key],['keyup',key]]);
  assert.equal(shade.hidden,true);
 }
 fire(menu,'click');for(const fn of shade.events.touchstart)fn({target:shade,preventDefault(){},stopPropagation(){}});
 assert.equal(shade.hidden,true);fire(menu,'click');api.reset();assert.equal(shade.hidden,true);
 fire(byLabel('Touch settings'),'click');const profile=byLabel('Game / control profile');profile.value='wowretail';fire(profile,'change');
 fire(byLabel('Close settings'),'click');assert.equal(bag.hidden,true);
});

test('EUI dock copies exact mobile codes only on request and supports retries',async()=>{
 const {window,storage,byLabel,fire}=mountedOverlay({ctNative:true});
 const dock=byLabel('Right-thumb v18 codes'),start=byLabel('Copy EUI codes');
 const clicks=[];window.navigator.clipboard={writeText:async v=>{clicks.push(v);}};
 assert.equal(dock.hidden,true);fire(start,'click');assert.equal(dock.hidden,false);
 assert.equal(clicks.length,0);
 for(const n of [1,1,2,3,4]){
   fire(byLabel('Copy EUI part '+n),'click');await new Promise(resolve=>setImmediate(resolve));
   assert.equal(clicks.at(-1),fs.readFileSync(path.join(__dirname,'../presets/Forever-Thumb-v18-part'+n+'.txt'),'utf8'));
   assert.equal(storage.get('cloudtouch.eui.thumb18.lastCopy'),String(n));
 }
 window.navigator.clipboard.writeText=async()=>{throw Error('unavailable');};
 fire(byLabel('Copy EUI part 1'),'click');await new Promise(resolve=>setImmediate(resolve));
 assert.match(dock.children[0].textContent,/failed/);
 assert.equal(storage.get('cloudtouch.eui.thumb18.lastCopy'),'4');
 fire(byLabel('Close EUI codes'),'click');assert.equal(dock.hidden,true);
});
test('Right thumb v18 removes the camera pad and preserves direct keys',()=>{
 const {api,window,document,advance,byLabel,fire}=mountedOverlay({ctNative:true,thumbCamera:true,thumbDirect:true,thumbOff:{3:true}});
 const events=[];
 window.KeyboardEvent=class {constructor(type,init){Object.assign(this,init,{type});}};
 document.activeElement={dispatchEvent:e=>events.push([e.type,e.code])};
 fire(byLabel('Close settings'),'click');
 if(byLabel('Connect controller'))fire(byLabel('Connect controller'),'click');
 const camera=byLabel('Center right camera'),axis=()=>api.read().find(Boolean).axes[2];
 const send=(el,t,x,id=1)=>el.events['pointer'+t].forEach(fn=>fn({button:0,pointerId:id,clientX:x,clientY:100,preventDefault(){},stopPropagation(){}}));
 assert.equal(camera,undefined);assert.equal(byLabel('Direct slot 4').hidden,true);
 assert.equal(api.settings.cameraMode,'screen');
 send(byLabel('Direct slot 1'),'down',0,2);advance(90);
 assert.deepEqual(events,[['keydown','Digit1'],['keyup','Digit1']]);assert.equal(axis(),0);
});
test('Right thumb v18 keeps jump and interact above camera and honors moved controls',()=>{
 const {api}=boot('wow',{ctNative:true,ctBar:true,positions:{jump:[94,77],interact:[94,59]}});
 assert.deepEqual(plain(api.displayPosition('jump',94,77)),[94,59]);
 assert.deepEqual(plain(api.displayPosition('interact',94,59)),[94,44]);
 api.settings.positions.jump=[80,32];
 assert.deepEqual(plain(api.displayPosition('jump',94,77)),[80,32]);
});

test('Forever joystick requires a deliberate pull, releases to run and stops safely',()=>{
 const {api,byLabel,fire,advance}=mountedOverlay({ctNative:true});
 fire(byLabel('Close settings'),'click');
 if(byLabel('Connect controller'))fire(byLabel('Connect controller'),'click');
 const stick=byLabel('Movement'),axis=()=>api.read().find(Boolean).axes[1];
 const send=(type,y)=>stick.events['pointer'+type].forEach(fn=>fn({pointerType:'mouse',pointerId:77,clientX:380,clientY:y,stopPropagation(){},preventDefault(){}}));
 assert.equal(api.activeConfig().some(c=>c[0]==='autorun'),false);
 for(const [y,d,end,expected] of [[188,500,'up',0],[152,200,'up',0],[152,400,'cancel',0],[152,400,'up',-1]]){
   send('down',210);send('move',y);advance(d);send(end,y);assert.equal(axis(),expected);
 }
 send('down',210);assert.equal(axis(),0);send('up',210);
 send('down',210);send('move',152);advance(350);send('up',152);assert.equal(axis(),-1);api.reset();assert.equal(axis(),0);
});

test('WoW full-screen turn gain increases horizontal response, preserves grid and stops on lift',()=>{
 function sample(gain){
  const {api,touch,advance}=boot('wow',{thumbCamera:true,thumbScale:.96,thumbX:-2,screenTurnGain:gain});
  api.activate();assert.equal(api.settings.thumbScale,.96);assert.equal(api.settings.thumbX,-2);
  touch('touchstart',250,140,1);advance(75);touch('touchmove',264,144,1);
  const axes=Array.from(api.read().find(Boolean).axes);
  touch('touchend',264,144,1);assert.equal(api.read().find(Boolean).axes[2],0);
  return axes;
 }
 const base=sample(1),fast=sample(1.65);
 assert.ok(fast[2]>base[2]&&base[2]>0);assert.equal(fast[3],base[3]);
});

const wowEdition=fs.readFileSync(path.join(__dirname,'../companion/wow/Cloud-Touch-WoW.user.js'),'utf8');
test('WoW standalone saves separately, edits individual slots and suspends input for bags',()=>{
 const {api,storage,window,document,byLabel,fire,advance}=mountedOverlay({thumbScale:1,wowHoldMs:650},wowEdition);
 assert.deepEqual(Array.from(api.activeConfig(),c=>c[0]),['move','look','jump','interact']);
 assert.equal(byLabel('Game / control profile'),undefined);
 assert.equal(api.settings.wowHoldMs,undefined);
 assert.equal(api.settings.thumbScale,.96);
 assert.equal(JSON.parse(storage.get('wow-touch-settings-v7')).wowHoldMs,650);
 window.KeyboardEvent=class {constructor(type,init){Object.assign(this,init,{type});}};
 document.activeElement={dispatchEvent(){}};
 fire(byLabel('Toggle slot 1'),'click');
 assert.equal(JSON.parse(storage.get('cloudtouch-wow-only-v1')).thumbOff[0],true);
 fire(byLabel('Close settings'),'click');
 if(byLabel('Connect controller'))fire(byLabel('Connect controller'),'click');
 const bag=byLabel('Toggle all bags'),one=byLabel('Direct slot 1'),two=byLabel('Direct slot 2');
 assert.ok(one.hidden&&!two.hidden);
 fire(bag,'click');assert.ok(two.hidden&&api.screenActive());advance(90);
 fire(bag,'click');assert.ok(one.hidden&&!two.hidden&&api.screenActive());
});
test('WoW joystick overdrag never arms auto-run; the button owns the latch',()=>{
 const {api,byLabel,fire,advance}=playWow();
 const stick=byLabel('Movement'),run=byLabel('Toggle auto-run'),axes=()=>api.read().find(Boolean).axes;
 const send=(type,x=380,y=210)=>stick.events['pointer'+type].forEach(fn=>fn({pointerType:'mouse',pointerId:77,clientX:x,clientY:y,stopPropagation(){},preventDefault(){}}));
 send('down');send('move',380,152);advance(600);assert.equal(axes()[1],-1);send('up');
 assert.equal(axes()[1],0);assert.equal(run.getAttribute('aria-pressed'),'false');
 fire(run,'click');assert.equal(axes()[1],-1);
 send('down');send('move',403);assert.ok(axes()[0]>0&&axes()[1]<0);send('up');assert.equal(axes()[1],-1);
 send('down');send('up');assert.equal(axes()[1],-1);
 send('down');send('move',380,250);assert.ok(axes()[1]>0);send('up');assert.equal(axes()[1],-1);
 advance(500);fire(run,'click');assert.equal(axes()[1],0);
});

test('WoW standalone normal touches have no hold-to-right-click conversion and import code lengths stay intact',()=>{
 const {api}=boot('wow',{},wowEdition);
 const bridge=api.createWowRightBridge(()=>0,()=>false,()=>{},()=>1,()=>{});
 const dc={};bridge.begin(1,80,50,{left:0,top:0,width:100,height:100});
 for(const kind of ['absolute','down','up']){const p=testInputFrame(kind);assert.equal(bridge.observe(dc,api.identifyInputFrame(p),p,()=>assert.fail('unexpected conversion')),false);}
 const codes=wowEdition.match(/!EUI_[A-Za-z0-9()]+/g);
 assert.equal(codes.length,5);assert.ok(codes.every(c=>c.length<2000));
 const decoded=codes.map(code=>{
   const bytes=[];let bits=0,count=0;
   for(const c of code.slice(5)){
     bits|='abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789()'.indexOf(c)<<count;
     count+=6;
     if(count>=8){bytes.push(bits&255);bits>>>=8;count-=8;}
   }
   return require('node:zlib').inflateRawSync(Buffer.from(bytes)).toString();
 });
 assert.ok(!decoded.join('').includes('EllesmereUIDamageMeters'));
 assert.ok(decoded.join('').includes('objectiveFontSizen13;'));
 assert.ok(decoded.every(s=>s.includes('partialImportT')&&s.includes('clients7:forever')));
 for(const field of ['sidebarVisibilitys5:never','customWidthn262;','thicknessn240;','fontScalen130;','groupButtonT','durationOffsetYn-14;','visibilitys6:always','overrideNumRowsn1;'])
   assert.ok(decoded.join('').includes(field),field);
});

for(const mode of ['webkit','standard'])test('WoW corner PiP opens, returns and tracks external exit via '+mode,async()=>{
 const {document,byLabel,fire}=mountedOverlay({},wowEdition);
 const button=byLabel('Picture in Picture');
 assert.ok(button.hidden);fire(byLabel('Close settings'),'click');
 assert.equal(button.hidden,false);assert.equal(button.className,'pip-toggle');
 const v=Object.assign(document.createElement('video'),{clientWidth:500,clientHeight:300,isConnected:true,currentSrc:'blob:game',readyState:3,disablePictureInPicture:true});
 v.removeEventListener=(k,f)=>{v.events[k]=v.events[k].filter(h=>h!==f);};
 const emit=type=>{for(const f of [...v.events[type]])f({type});};
 document.querySelectorAll=q=>q==='video'?[v]:[];
 let close;
 if(mode==='webkit'){
   v.webkitSetPresentationMode=m=>{v.webkitPresentationMode=m;emit('webkitpresentationmodechanged');};
   close=()=>v.webkitSetPresentationMode('inline');
 }else{
   v.requestPictureInPicture=async()=>{document.pictureInPictureElement=v;emit('enterpictureinpicture');return {};};
   close=document.exitPictureInPicture=async()=>{document.pictureInPictureElement=null;emit('leavepictureinpicture');};
 }
 const tap=async()=>{fire(button,'click');await new Promise(resolve=>setImmediate(resolve));};
 for(const external of [false,true]){
   await tap();assert.equal(button.getAttribute('aria-pressed'),'true');assert.equal(v.disablePictureInPicture,false);
   if(external)await close();else await tap();
   assert.equal(button.getAttribute('aria-pressed'),'false');assert.equal(v.disablePictureInPicture,true);
 }
 document.pictureInPictureEnabled=false;
 await tap();assert.equal(button.getAttribute('aria-pressed'),'false');assert.equal(button.disabled,false);
});

function playWow(){
 const h=mountedOverlay({},wowEdition),{byLabel,fire,window,document}=h;
 const keys=[];
 window.KeyboardEvent=class{constructor(type,o){Object.assign(this,o,{type});}};
 document.activeElement={dispatchEvent:e=>keys.push(e.type+e.code)};
 fire(byLabel('Close settings'),'click');
 if(byLabel('Connect controller'))fire(byLabel('Connect controller'),'click');
 const openToolbar=()=>{const b=byLabel('Show Cloud Touch toolbar');if(b)fire(b,'click');};
 return {...h,keys,openToolbar};
}
test('WoW panel shortcuts pause zones and allow manual resync after a native close',()=>{
 const {api,fire,byLabel,advance}=playWow();
 for(const name of ['Character','Spellbook','Talents','World map','Quest log','Social','Inventory bags']){
   const toggle=()=>{fire(byLabel('Micro menu'),'click');fire(byLabel(name),'click');advance(100);};
   toggle();assert.ok(api.screenActive()&&byLabel('Direct slot 1').hidden);
   assert.equal(api.wowRightEligible(),false);
   toggle();assert.ok(api.screenActive()&&!byLabel('Direct slot 1').hidden);
 }
 fire(byLabel('Toggle all bags'),'click');api.escapePress();assert.equal(api.screenActive(),true);assert.equal(byLabel('Resume controls'),undefined);
});
test('WoW blur and pagehide clear held keys, movement and run locks',()=>{
 for(const type of ['blur','pagehide']){
  const {api,emit,byLabel,keys,advance}=playWow();
  const stick=byLabel('Movement');
  for(const [event,y] of [['pointerdown',210],['pointermove',145]]){
   for(const f of stick.events[event])f({pointerType:'mouse',pointerId:1,clientX:380,clientY:y,stopPropagation(){},preventDefault(){}});
  }
  assert.ok(stick.classList.contains('moving'));
  for(const f of byLabel('Direct slot 1').events.pointerdown)f({button:0,preventDefault(){},stopPropagation(){}});
  assert.equal(keys.length,1);emit(type);advance(500);
  assert.deepEqual(keys,['keydownDigit1','keyupDigit1']);
  assert.ok(api.read().find(Boolean).axes.every(x=>x===0));
  assert.ok(!stick.classList.contains('moving')&&!stick.classList.contains('run-locked'));
 }
});
test('WoW editor supports drag, size, save and cancel without key presses',()=>{
 const {byLabel,fire,api,group,storage,keys}=playWow();
 const slot=byLabel('Direct slot 6'),item=byLabel('Direct slot 13');
 slot.parentElement.getBoundingClientRect=()=>({left:0,top:0,width:500,height:300});
 assert.equal(item.style.top,byLabel('Direct slot 14').style.top);
 fire(byLabel('Touch settings'),'click');fire(byLabel('Edit touch zones'),'click');
 const start=parseFloat(slot.style.left),width=parseFloat(slot.style.width);
 const send=(type,x)=>slot.events[type].forEach(f=>f({pointerId:1,button:0,clientX:x,clientY:250,preventDefault(){},stopPropagation(){}}));
 send('pointerdown',start);send('pointermove',start-6);send('pointerup',start-6);
 assert.ok(parseFloat(slot.style.left)<start);
 const click=title=>fire(group(title).children.find(c=>c.textContent===title),'click');
 click('−');click('Save');assert.equal(JSON.parse(storage.get('cloudtouch-wow-only-v1')).zoneLayout[5].size,72);
 fire(byLabel('Edit touch zones'),'click');click('Reset slot');click('Cancel');
 fire(byLabel('Close settings'),'click');assert.equal(api.settings.zoneLayout[5].size,72);
 assert.ok(parseFloat(slot.style.width)<width);assert.deepEqual(keys,[]);
});
test('v256 adaptive screen curves preserve fine control, separate axes and reach full output at fast swipe speeds',()=>{
 const {api}=playWow();
 api.settings.adaptiveCamera=true;api.settings.cameraMode='screen';
 let prevX=0,prevY=0;
 for(let i=1;i<=140;i++){
  const d=i/100*20,x=api.precisionVector(d,0,20)[0],y=api.precisionVector(0,d,20)[1];
  assert.ok(x>=prevX&&y>=prevY&&x<=1&&y<=1);
  assert.equal(api.precisionVector(-d,0,20)[0],-x);
  assert.equal(api.precisionVector(0,-d,20)[1],-y);
  prevX=x;prevY=y;
 }
 assert.equal(prevX,1);assert.equal(prevY,1);
 const x=api.precisionVector(8,0,20)[0],y=api.precisionVector(0,8,20)[1];
 assert.ok(x>.5&&x<.9);assert.ok(y>x&&y<.95);
 assert.equal(api.precisionVector(18,0,20)[0],1);assert.equal(api.precisionVector(0,18,20)[1],1);
 assert.equal(api.precisionVector(0,0,20)[0],0);
 const mixed=api.precisionVector(16,1,20);
 assert.ok(mixed[0]>.9&&mixed[1]<.1,'near-horizontal assist remains effective');
 // Other camera modes retain the established formula.
 api.settings.cameraMode='joystick';const [a,b]=api.precisionVector(8,8,20);assert.equal(a,b);
 api.settings.cameraMode='screen';api.settings.adaptiveCamera=false;
 const v=api.precisionVector(8,8,20);assert.equal(v[0],v[1]);
});
test('WoW inventory ordinary movement passes native input unchanged',()=>{
 const {api,fire,byLabel,advance}=playWow();fire(byLabel('Toggle all bags'),'click');advance(100);
 const bridge=api.wowRightBridge,dc={};bridge.begin(1,80,50,{left:0,top:0,width:100,height:100});
 for(const kind of ['absolute','down','up']){const p=testInputFrame(kind);assert.equal(bridge.observe(dc,api.identifyInputFrame(p),p,()=>assert.fail('native touch intercepted')),false);}
});
test('Inventory releases held controls and clears all 14 zones through resize',()=>{
 const {byLabel,fire,advance,emit,api,keys}=playWow();
 const jump=byLabel('Jump'),use=byLabel('Interact'),bag=byLabel('Toggle all bags');
 const check=hidden=>{
   for(const el of [jump,use,...Array.from({length:14},(_,i)=>byLabel('Direct slot '+(i+1)))])
     assert.equal(!!el.hidden,hidden,el.getAttribute('aria-label'));
   assert.equal(api.screenActive(),true);
 };
 check(false);
 const down=()=>jump.events.pointerdown.forEach(f=>f({pointerId:22,button:0,preventDefault(){},stopPropagation(){}}));
 down();assert.equal(jump.dataset.hold,'22');
 fire(bag,'click');check(true);assert.equal(jump.dataset.hold,undefined);
 down();assert.equal(jump.dataset.hold,undefined);
 assert.ok(!api.wowRightEligible());emit('resize');check(true);
 advance(120);fire(bag,'click');check(false);advance(120);
 assert.deepEqual(keys,['keydownKeyB','keyupKeyB','keydownKeyB','keyupKeyB']);
 fire(byLabel('Micro menu'),'click');fire(byLabel('Inventory bags'),'click');check(true);
 api.escapePress();check(false);
});
test('Physical B and Escape track bags without matching synthetic or repeated keys',()=>{
 const {emit,byLabel}=playWow();
 const press=(overrides={})=>emit('keydown',{code:'KeyB',isTrusted:true,...overrides});
 for(const options of [{repeat:true},{isTrusted:false},{target:{tagName:'INPUT'}},{ctrlKey:true}])press(options);
 assert.ok(!byLabel('Jump').hidden);press();assert.ok(byLabel('Jump').hidden);
 press({code:'Escape'});assert.ok(!byLabel('Jump').hidden);
});
test('Removed resume buttons and hold preferences; toggle available beside Escape',()=>{
 const {byLabel,fire}=playWow();
 const use=byLabel('Toggle right-click for items');assert.ok(use);
 assert.equal(byLabel('Resume controls'),undefined);
 assert.equal(byLabel('Inventory hold (ms)'),undefined);
 assert.equal(byLabel('Hold tolerance (px)'),undefined);
 assert.ok(!wowEdition.includes('Hold to right-click'));
 fire(byLabel('Toggle all bags'),'click');assert.equal(use.getAttribute('aria-pressed'),'false');
});
test('Persistent Use mode stays on until toggled, across native event orders',()=>{
 for(const order of ['early','late']){
  const {api,fire,byLabel,advance}=playWow();fire(byLabel('Toggle all bags'),'click');advance(120);
  const use=byLabel('Toggle right-click for items');assert.ok(!use.parentElement.hidden);
  fire(use,'click');assert.equal(use.getAttribute('aria-pressed'),'true');advance(8100);assert.equal(use.getAttribute('aria-pressed'),'true');
  const b=api.wowRightBridge,dc={},sent=[];
  const pair=()=>{for(const k of ['absolute','down','up']){const v=testInputFrame(k);b.observe(dc,api.identifyInputFrame(v),v,p=>sent.push(api.identifyInputFrame(p).button));}};
  b.begin(1,80,50,{left:0,top:0,width:100,height:100});
  if(order==='early')pair();advance(60);b.end(1,80,50);if(order==='late')pair();advance(150);assert.deepEqual(sent.filter(v=>v!=null),[3,3]);
  fire(use,'click');assert.equal(use.getAttribute('aria-pressed'),'false');
 }
});
test('Screen axis curves keep both fast endpoints and vertical quick response',()=>{
 const {api}=playWow();
 assert.ok(api.precisionVector(0,1,25)[1]>api.precisionVector(1,0,25)[0]);
 assert.ok(api.precisionVector(0,18,25)[1]>api.precisionVector(18,0,25)[0]);
 assert.equal(api.precisionVector(30,0,25)[0],1);assert.equal(api.precisionVector(0,30,25)[1],1);
});
test('WoW toolbar leaves keyboard and paste to the native stream',()=>{
 const {byLabel}=playWow();
 assert.ok(!byLabel('Open keyboard')&&!byLabel('Paste via GeForce NOW'));
 assert.ok(byLabel('Touch settings')&&byLabel('Native mouse / touch mode'));
 assert.ok(!wowEdition.includes('streamTool('));
});
test('Compact v35 copy with five fallback codes',async()=>{
 const {window,byLabel,fire}=mountedOverlay({},wowEdition),copies=[];
 window.navigator.clipboard={writeText:async c=>copies.push(c)};
 const click=async name=>{fire(byLabel(name),'click');await new Promise(r=>setImmediate(r));};
 const row=byLabel('Copy EUI part 1').parentElement;
 assert.equal(copies.length,0);await click('Copy EUI profile');
 assert.ok(row.hidden);assert.equal(copies.length,1);assert.ok(copies[0].length<6000);
 const parts=wowEdition.match(/!EUI_[a-zA-Z0-9()]+/g);
 assert.equal(copies[0],'!EUI_'+wowEdition.split("const fullProfile='!EUI_'+'")[1].split("'")[0]);
 await click('Split codes');assert.equal(row.hidden,false);
 for(let i=1;i<=5;i++)await click('Copy EUI part '+i);
 assert.deepEqual(copies.slice(1),parts);
 window.navigator.clipboard.writeText=async()=>{throw Error()};
 await click('Copy full profile again');assert.equal(byLabel('Manual EUI copy').value,copies[0]);
});

test('Corner centers match measured portrait-free landscape stream',()=>{
 const {byLabel,fire}=playWow();
 byLabel("Direct slot 6").parentElement.getBoundingClientRect=()=>({left:0,top:0,width:500,height:300});
 fire(byLabel('Touch settings'),'click');fire(byLabel('Edit touch zones'),'click');
 for(const [id,x,bottom] of [[6,1106,49],[10,1237,114],[9,1303,114],[13,1372,182],[14,1440,182]]){
  const el=byLabel('Direct slot '+id),s=500/1360;
  assert.ok(Math.abs(parseFloat(el.style.left)/s*666/640+60.4-x)<3);
  assert.ok(Math.abs((150+320*s-parseFloat(el.style.top))/s*666/640-bottom)<3);
 }
});
test('WoW guides expire without disabling taps and stay on during editing',()=>{
 const {api,advance,byLabel,fire}=playWow();
 const slot=byLabel('Direct slot 1');
 api.settings.thumbGuide=true;
 fire(byLabel('Touch settings'),'click');fire(byLabel('Close settings'),'click');
 advance(9999);assert.equal(slot.textContent,'1');
 advance(1);assert.equal(slot.textContent,'');assert.equal(slot.hidden,false);
 assert.equal(api.settings.thumbGuide,false);
 api.settings.thumbGuide=true;
 fire(byLabel('Touch settings'),'click');fire(byLabel('Edit touch zones'),'click');
 advance(12000);assert.equal(slot.textContent,'1');
});
test('Single persistent right-click toggle handles moved touches and resets on Escape',()=>{
 const {api,fire,byLabel,advance,touch}=playWow();
 fire(byLabel('Toggle all bags'),'click');advance(120);
 api.document.querySelectorAll=()=>[{getBoundingClientRect:()=>({left:0,top:0,width:500,height:300,right:500,bottom:300})}];
 const use=byLabel('Toggle right-click for items'),feedback=byLabel('Inventory input status');
 assert.ok(!use.parentElement.hidden);
 assert.equal(use.getAttribute('aria-pressed'),'false');
 assert.equal(byLabel('Repeat right-click while inventory is open'),undefined);
 const finger=(type,x)=>touch(type,x,150,1,null,true);
 fire(use,'click');advance(9000);
 const sent=[],dc={};
 for(let i=0;i<2;i++){
   finger('touchstart',400);advance(30);finger('touchmove',440);finger('touchend',440);
   for(const k of ['absolute','down','up']){const v=testInputFrame(k);api.wowRightBridge.observe(dc,api.identifyInputFrame(v),v,p=>sent.push(api.identifyInputFrame(p).button));}
   advance(110);assert.equal(feedback.textContent,'Click sent');
 }
 assert.deepEqual(sent.filter(v=>v!=null),[3,3,3,3]);assert.equal(use.getAttribute('aria-pressed'),'true');
 api.escapePress();assert.equal(use.getAttribute('aria-pressed'),'false');assert.ok(api.screenActive());
});
test('Right-click toggle always available for traders without autoarming or hiding combat before selection',()=>{
 const {api,fire,byLabel,advance}=playWow(),interact=byLabel('Interact'),use=byLabel('Toggle right-click for items');
 assert.ok(!use.parentElement.hidden);
 const e={pointerId:22,button:0,preventDefault(){},stopPropagation(){}};
 for(const f of interact.events.pointerdown)f({...e,type:'pointerdown'});
 for(const f of [...interact.events.pointerup])f({...e,type:'pointerup'});
 advance(100);
 assert.ok(!use.parentElement.hidden);assert.equal(use.getAttribute('aria-pressed'),'false');assert.equal(api.screenActive(),true);
 fire(use,'click');assert.equal(use.getAttribute('aria-pressed'),'true');assert.equal(api.screenActive(),false);
 assert.equal(byLabel('Direct slot 1').hidden,true);
 fire(use,'click');assert.equal(use.getAttribute('aria-pressed'),'false');assert.ok(!use.parentElement.hidden);
 assert.equal(byLabel('Resume controls'),undefined);assert.equal(api.screenActive(),true);
});
test('Safari settings retain only EUI import and hovering button configuration',()=>{
 const {byLabel}=mountedOverlay({},wowEdition);
 for(const name of ['Copy quest outline','Copy world tooltip position','Copy upper timer positions','Copy left bag tooltip command','Copy XP bar update','Copy FTA tracker replacement','Copy installed version','Camera mode','Screen swipe gain','Horizontal correction (%)'])assert.equal(byLabel(name),undefined,name);
 for(const name of ['Copy EUI profile','Edit touch zones','Copy ability keybindings','Copy bag and menu keybindings','Control size','Control opacity','Control to resize'])assert.ok(byLabel(name),name);
});

test('Explicit right-click always emits one right pair even if the finger moves',()=>{
 for(const order of ['early-pair','down-then-drag','drag-before-any-packet','late-pair','overlong']){
  const {api,advance}=playWow(),b=api.wowRightBridge,dc={},sent=[],messages=[];api.armUse(true);
  const feed=k=>{const v=testInputFrame(k);if(!b.observe(dc,api.identifyInputFrame(v),v,p=>sent.push(api.identifyInputFrame(p).button)))sent.push(api.identifyInputFrame(v).button);};
  b.begin(1,80,50,{left:0,top:0,width:100,height:100},m=>messages.push(m));
  if(['early-pair','down-then-drag'].includes(order)){feed('absolute');feed('down');}
  if(order==='early-pair')feed('up');
  advance(order==='overlong'?6500:30);
  if(['drag-before-any-packet','overlong'].includes(order)){feed('absolute');feed('down');feed('up');}
  if(order==='down-then-drag')feed('up');
  b.end(1,50,50);
  if(order==='late-pair'){feed('absolute');feed('down');feed('up');}
  advance(350);
  assert.deepEqual(sent.filter(v=>v!=null),[3,3],order);
  assert.deepEqual(messages,['Click sent'],order);
 }
});
test('Explicit Use with missing cursor position or failed right down cannot fall back to left',()=>{
 for(const failure of ['no-position','right-down-error']){
  const {api,advance}=playWow(),b=api.wowRightBridge,dc={},sent=[];api.armUse(true);
  const feed=k=>{const v=testInputFrame(k);if(!b.observe(dc,api.identifyInputFrame(v),v,p=>{if(failure==='right-down-error')throw Error('send');sent.push(api.identifyInputFrame(p).button);}))sent.push(api.identifyInputFrame(v).button);};
  b.begin(1,80,50,{left:0,top:0,width:100,height:100});
  if(failure==='right-down-error')feed('absolute');
  feed('down');advance(30);b.end(1,80,50);feed('up');advance(400);
  assert.deepEqual(sent.filter(v=>v!=null),[],failure);
 }
});
test('Explicit Use suppresses duplicate native events after successful right click and restores normal mode on next gesture',()=>{
 const {api,advance}=playWow(),b=api.wowRightBridge,dc={},sent=[];api.armUse(true);
 const feed=k=>{const v=testInputFrame(k);if(!b.observe(dc,api.identifyInputFrame(v),v,p=>sent.push(api.identifyInputFrame(p).button)))sent.push(api.identifyInputFrame(v).button);};
 const bounds={left:0,top:0,width:100,height:100};
 b.begin(1,80,50,bounds);feed('absolute');feed('down');feed('up');advance(30);b.end(1,80,50);
 feed('down');feed('up');advance(110);assert.deepEqual(sent.filter(v=>v!=null),[3,3]);
 api.armUse(false);b.begin(2,80,50,bounds);feed('absolute');feed('down');feed('up');advance(30);b.end(2,80,50);
 assert.deepEqual(sent.filter(v=>v!=null),[3,3,1,1]);
});

test('Right-click preserves native coordinate despite a different Safari rectangle; subsequent drag packets suppressed',()=>{
 const {api,advance}=playWow(),b=api.wowRightBridge,dc={},sent=[];api.armUse(true);
 const feed=k=>{const v=testInputFrame(k);if(!b.observe(dc,api.identifyInputFrame(v),v,p=>sent.push(api.identifyInputFrame(p))))sent.push(api.identifyInputFrame(v));};
 b.begin(1,20,25,{left:0,top:0,width:100,height:100});
 feed('absolute');feed('down');feed('absolute');feed('up');
 advance(150);feed('absolute');feed('down');feed('up');b.end(1,90,65);
 assert.equal(sent.length,3);
 assert.deepEqual(plain(sent[0].xy),[80,50]);
 assert.deepEqual(sent.slice(1).map(p=>p.button),[3,3]);
});

test('Right-click calibration changes only native explicit click position in transport units',()=>{
 const {api,advance}=playWow(),b=api.wowRightBridge,dc={},sent=[];api.armUse(true);
 const feed=k=>{const v=testInputFrame(k);if(!b.observe(dc,api.identifyInputFrame(v),v,p=>sent.push(api.identifyInputFrame(p))))sent.push(api.identifyInputFrame(v));};
 const bounds={left:0,top:0,width:100,height:100};
 api.settings.rightOffsetX=3;api.settings.rightOffsetY=-5;
 b.begin(1,20,25,bounds);feed('absolute');feed('down');feed('up');b.end(1,20,25);advance(150);
 assert.deepEqual(plain(sent[0].xy),[83,45]);assert.deepEqual(sent.slice(1).map(p=>p.button),[3,3]);
 sent.length=0;api.armUse(false);b.begin(2,80,50,bounds);feed('absolute');feed('down');b.end(2,80,50);feed('up');
 assert.deepEqual(plain(sent[0].xy),[80,50]);
});

test('Escape uses one 110ms key pulse for even a very short tap',()=>{
 const {api,advance,keys,byLabel,openToolbar}=playWow(),esc=byLabel('Escape');
 const e={pointerId:3,button:0,preventDefault(){},stopPropagation(){}};
 for(const f of esc.events.pointerdown)f({...e,type:'pointerdown'});
 for(const f of [...esc.events.pointerup])f({...e,type:'pointerup'});
 assert.deepEqual(keys,['keydownEscape']);advance(109);assert.deepEqual(keys,['keydownEscape']);advance(1);assert.deepEqual(keys,['keydownEscape','keyupEscape']);
});
test('Escape bypasses text input focus and resets right-click mode',()=>{
 const {api,advance,window,document,byLabel,fire}=playWow(),keys=[];
 document.activeElement={tagName:'INPUT',dispatchEvent:()=>assert.fail('wrong target')};
 document.body.dispatchEvent=e=>keys.push(e.type+e.code);
 fire(byLabel('Toggle right-click for items'),'click');
 api.escapePress();advance(110);assert.deepEqual(keys,['keydownEscape','keyupEscape']);assert.equal(byLabel('Toggle right-click for items').getAttribute('aria-pressed'),'false');
});

test('WoW bindings copy is restricted to unique current slot keys and native utility mappings',async()=>{
 const {api,window,byLabel,fire}=mountedOverlay({},wowEdition);
 let copied='';window.navigator.clipboard={writeText:async s=>{copied=s}};
 const tap=async label=>{fire(byLabel(label),'click');await new Promise(r=>setImmediate(r));};
 await tap('Copy ability keybindings');assert.match(copied,/1234567890-=FG/);
 assert.match(copied,/ACTIONBUTTON/);assert.match(copied,/MULTIACTIONBAR1BUTTON/);
 assert.match(copied,/SaveBindings\(GetCurrentBindingSet\(\)\)/);assert.ok(copied.length<=255);
 api.settings.thumbKeys={0:'Z'};await tap('Copy ability keybindings');assert.match(copied,/Z234567890-=FG/);
 api.settings.thumbKeys={0:'B'};copied='';await tap('Copy ability keybindings');assert.equal(copied,'');
 api.settings.thumbKeys={0:'2'};await tap('Copy ability keybindings');assert.equal(copied,'');
 await tap('Copy bag and menu keybindings');assert.ok(copied.length<=255);assert.match(copied,/BCPNLMO/);assert.match(copied,/OPENALLBAGS/);
});
test('Escape handles a trusted touch without a pointer event, and deduplicates the normal pointer path',()=>{
 for(const pointerFirst of [false,true]){
  const {byLabel,keys,touch,pointer,advance,openToolbar}=playWow(),esc=byLabel('Escape');
  if(pointerFirst)pointer('pointerdown',50,130,22,esc);
  touch('touchstart',50,130,22,esc,true);
  if(pointerFirst)pointer('pointerup',50,130,22,esc);
  touch('touchend',50,130,22,esc,true);
  advance(120);
  assert.deepEqual(keys,['keydownEscape','keyupEscape']);
 }
});
test('WoW bottom utility row contains Escape and right-click, not either menu',()=>{
 const {api,byLabel,fire,openToolbar,keys,advance}=playWow();
 const esc=byLabel('Escape'),right=byLabel('Toggle right-click for items'),toggle=byLabel('Show Cloud Touch toolbar'),bag=byLabel('Toggle all bags'),menu=byLabel('Micro menu');
 assert.equal(esc.parentElement,bag.parentElement);assert.equal(right.parentElement,menu.parentElement);
 assert.notEqual(esc.parentElement,toggle.parentElement);
 assert.equal(esc.hidden,false);assert.equal(right.hidden,false);
 assert.equal(byLabel('Open game menu'),undefined);
 assert.equal(esc.style.top,bag.style.top);assert.equal(right.style.top,menu.style.top);
 assert.ok(parseFloat(esc.style.left)>parseFloat(menu.style.left));
 assert.ok(parseFloat(right.style.left)<parseFloat(bag.style.left));
 openToolbar();assert.equal(esc.hidden,false);assert.equal(right.hidden,false);
 fire(byLabel('Hide Cloud Touch toolbar'),'click');assert.ok(!esc.hidden&&!right.hidden);
 fire(bag,'click');advance(120);
 fire(right,'click');assert.equal(right.getAttribute('aria-pressed'),'true');assert.ok(api.wowRightEligible());assert.ok(!right.hidden);
 fire(right,'click');assert.equal(right.getAttribute('aria-pressed'),'false');
 fire(right,'click');advance(500);
 fire(esc,'click');advance(110);assert.deepEqual(keys.slice(-2),['keydownEscape','keyupEscape']);
 assert.equal(right.getAttribute('aria-pressed'),'false');assert.equal(api.screenActive(),true);
 fire(menu,'click');const grid=byLabel('Character').parentElement;
 assert.ok(!grid.children.includes(esc)&&!grid.children.includes(right));
 fire(byLabel('Touch settings'),'click');assert.ok(esc.hidden&&right.hidden);
});
test('WoW toolbar cleanup preserves every compact and recovery EUI string byte-for-byte',()=>{
 const prior=fs.readFileSync(path.join(__dirname,'../companion/wow/releases/1.1.245.txt'),'utf8');
 const cleaned=fs.readFileSync(path.join(__dirname,'../companion/wow/releases/1.1.246.txt'),'utf8');
 for(const re of [/!EUI_[A-Za-z0-9()]+/g,/!EUI[A-Za-z0-9_()]+/g]){
  assert.deepEqual(cleaned.match(re),prior.match(re));
 }
 for(const name of ['fullProfile','trackerOff','trackerOn']){
  const re=new RegExp('const '+name+'=[^;]+;');
  assert.equal(cleaned.match(re)?.[0],prior.match(re)?.[0]);
 }
});

test('EUI recovery can restore quest tracker and copy manually',async()=>{
 const {window,byLabel,fire}=mountedOverlay({},wowEdition);
 let copied='';window.navigator.clipboard={writeText:async c=>{copied=c}};
 const click=async label=>{fire(byLabel(label),'click');await new Promise(r=>setImmediate(r));};
 await click('Copy EUI profile');await click('Split codes');await click('Restore EUI quest tracker');
 assert.match(copied,/^!EUI_/);
 assert.equal(copied,'!EUI_'+wowEdition.split("const trackerOn='!EUI_'+'")[1].split("'")[0]);
 window.navigator.clipboard.writeText=async()=>{throw Error()};
 await click('Restore EUI quest tracker');assert.equal(byLabel('Manual EUI copy').value,copied);
});

test('WoW auto-run stays latched through bags, right-click mode, Escape and resize',()=>{
 const {api,byLabel,fire,advance,emit}=playWow(),run=byLabel('Toggle auto-run'),stick=byLabel('Movement');
 const axes=()=>plain(api.read().find(Boolean).axes).slice(0,2);
 assert.equal(run.hidden,false);assert.equal(run.getAttribute('aria-pressed'),'false');
 fire(run,'click');assert.deepEqual(axes(),[0,-1]);assert.ok(stick.classList.contains('run-locked'));
 fire(byLabel('Toggle all bags'),'click');assert.equal(run.hidden,false);assert.deepEqual(axes(),[0,-1]);
 assert.equal(run.getAttribute('aria-pressed'),'true');
 fire(byLabel('Toggle right-click for items'),'click');assert.deepEqual(axes(),[0,-1]);assert.equal(run.hidden,false);
 api.escapePress();assert.deepEqual(axes(),[0,-1]);
 emit('resize');assert.deepEqual(axes(),[0,-1]);
 advance(500);fire(byLabel('Toggle all bags'),'click');fire(run,'click');
 assert.deepEqual(axes(),[0,0]);assert.equal(run.getAttribute('aria-pressed'),'false');
 advance(500);fire(run,'click');emit('blur');assert.deepEqual(axes(),[0,0]);assert.equal(run.getAttribute('aria-pressed'),'false');
});
test('WoW auto-run preserves its button latch during PiP entry, exit and temporary Safari suspension',async()=>{
 const {document,byLabel,fire,api,emit,advance}=playWow();
 const button=byLabel('Picture in Picture'),run=byLabel('Toggle auto-run');
 const v=Object.assign(document.createElement('video'),{clientWidth:500,clientHeight:300,isConnected:true,currentSrc:'blob:game',readyState:3,disablePictureInPicture:true});
 v.removeEventListener=(k,f)=>{v.events[k]=v.events[k].filter(h=>h!==f);};
 const mode=m=>{v.webkitPresentationMode=m;for(const f of [...v.events.webkitpresentationmodechanged])f({type:'webkitpresentationmodechanged'});};
 v.webkitSetPresentationMode=m=>{emit('blur');mode(m);};
 document.querySelectorAll=q=>q==='video'?[v]:[];
 const axes=()=>plain(api.read().find(Boolean).axes).slice(0,2);
 const tap=async()=>{fire(button,'click');await new Promise(r=>setImmediate(r));};
 fire(run,'click');assert.deepEqual(axes(),[0,-1]);
 await tap();assert.equal(button.getAttribute('aria-pressed'),'true');assert.deepEqual(axes(),[0,-1]);
 emit('resize');assert.deepEqual(axes(),[0,-1]);
 document.hidden=true;api.reset('hidden');assert.deepEqual(axes(),[0,0]);assert.equal(run.getAttribute('aria-pressed'),'true');
 document.hidden=false;assert.deepEqual(axes(),[0,-1]);
 await tap();assert.equal(button.getAttribute('aria-pressed'),'false');assert.deepEqual(axes(),[0,-1]);
 advance(500);fire(run,'click');assert.deepEqual(axes(),[0,0]);
 advance(500);fire(run,'click');emit('pagehide');assert.deepEqual(axes(),[0,0]);assert.equal(run.getAttribute('aria-pressed'),'false');
});

test('WoW auto-run responds to trusted touch only and deduplicates pointer plus touch',()=>{
 for(const pointerFirst of [false,true]){
  const {api,byLabel,touch,pointer,advance}=playWow(),run=byLabel('Toggle auto-run');
  if(pointerFirst)pointer('pointerdown',130,190,21,run);
  touch('touchstart',130,190,21,run,true);
  if(pointerFirst)pointer('pointerup',130,190,21,run);
  touch('touchend',130,190,21,run,true);
  assert.equal(api.read().find(Boolean).axes[1],-1);
  advance(25);
  pointer('pointerdown',130,190,22,run);pointer('pointerup',130,190,22,run);
  assert.equal(api.read().find(Boolean).axes[1],0);
 }
});
test('WoW auto-run follows visible joystick and mirrors left-handed geometry without overlap',()=>{
 const {api,byLabel,emit}=playWow(),run=byLabel('Toggle auto-run'),move=byLabel('Movement');
 move.parentElement.getBoundingClientRect=()=>({left:0,top:0,width:874,height:402,right:874,bottom:402});
 emit('resize');
 const x=el=>parseFloat(el.style.left),w=el=>parseFloat(el.style.width);
 assert.ok(x(run)-x(move)>(w(run)+w(move))/2);
 assert.ok(w(run)>=44);assert.ok(parseFloat(move.style.opacity)>=.72);
 api.settings.leftHanded=true;emit('resize');
 assert.ok(x(move)-x(run)>(w(run)+w(move))/2);assert.ok(x(run)-w(run)/2>=0);
 api.settings.autoRunButton=false;emit('resize');assert.equal(run.hidden,true);
});

function wowCameraHarness(){
 const h=playWow();
 h.document.querySelectorAll=()=>[{getBoundingClientRect:()=>({left:0,top:0,right:500,bottom:300,width:500,height:300})}];
 h.emit('resize');
 return {...h,axis:()=>plain(h.api.read().find(Boolean).axes).slice(2)};
}
test('WoW swipes still rotate in all panels, preserve taps and survive native closes',()=>{
 const {touch,advance,byLabel,fire,api,axis}=wowCameraHarness();
 for(const label of ['Inventory bags','Character','Spellbook','Quest log','World map','Social','Talents']){
  fire(byLabel('Micro menu'),'click');fire(byLabel(label),'click');advance(120);
  assert.ok(api.screenActive());
  assert.ok(byLabel('Direct slot 1').hidden);
  assert.ok(!touch('touchstart',180,110).prevented);
  assert.ok(!touch('touchmove',182,112).prevented);
  assert.ok(!touch('touchend',182,112).prevented);
  assert.deepEqual(axis(),[0,0]);
  touch('touchstart',180,110);advance(20);
  assert.ok(touch('touchmove',230,110).prevented);assert.ok(axis()[0]>0);
  advance(20);assert.ok(touch('touchmove',230,70).prevented);assert.ok(axis()[1]<0);
  touch('touchend',230,70);assert.deepEqual(axis(),[0,0]);
  // A native window can close without a corresponding Cloud Touch shortcut.
  touch('touchstart',100,100);advance(20);touch('touchmove',135,100);
  assert.ok(axis()[0]>0);touch('touchcancel',135,100);assert.deepEqual(axis(),[0,0]);
 }
});
test('WoW swipes recover from a missing touchend, including a reused identifier',()=>{
 const {touch,advance,axis}=wowCameraHarness();
 for(const id of [1,8,8]){
  touch('touchstart',130,150,id);advance(16);
  assert.ok(touch('touchmove',170,150,id).prevented);assert.ok(axis()[0]>0);
 }
 touch('touchend',170,150,8);assert.deepEqual(axis(),[0,0]);
});
test('WoW pointer-only swipes work without duplicating a paired touch gesture',()=>{
 for(const pointerFirst of [true,false]){
  const {touch,pointer,advance,axis,target}=wowCameraHarness();
  if(pointerFirst)pointer('pointerdown',100,100,1,target);
  touch('touchstart',100,100,4);
  if(!pointerFirst)pointer('pointerdown',100,100,1,target);
  advance(16);pointer('pointermove',140,100,1,target);assert.deepEqual(axis(),[0,0]);
  touch('touchmove',140,100,4);assert.ok(axis()[0]>0);
  pointer('pointerup',140,100,1,target);touch('touchend',140,100,4);assert.deepEqual(axis(),[0,0]);
  pointer('pointerdown',160,100,2,target);advance(16);
  assert.ok(pointer('pointermove',160,150,2,target).prevented);assert.ok(axis()[1]>0);
  pointer('pointercancel',160,150,2,target);assert.deepEqual(axis(),[0,0]);
 }
});
test('WoW micro menu dismisses without consuming swipe; explicit right click remains exclusive',()=>{
 const {touch,advance,byLabel,fire,api,axis}=wowCameraHarness();
 const shade=byLabel('Inventory bags').parentElement.parentElement;
 fire(byLabel('Micro menu'),'click');assert.equal(shade.hidden,false);
 touch('touchstart',200,120);assert.equal(shade.hidden,true);advance(16);
 assert.ok(touch('touchmove',260,120).prevented);assert.ok(axis()[0]>0);
 touch('touchend',260,120);
 api.armUse(true);touch('touchstart',200,120);advance(16);
 assert.ok(!touch('touchmove',260,120).prevented);assert.deepEqual(axis(),[0,0]);
 touch('touchend',260,120);api.armUse(false);
});

test('WoW utility controls avoid the complete stance, native utility, proc and combat bars',()=>{
 const {byLabel}=playWow(),buttons=['Toggle right-click for items','Toggle all bags','Micro menu','Escape'].map(byLabel);
 const scale=Math.min(500/1360,300/640),origin=250-(buttons[0].parentElement.getBoundingClientRect().left||0);
 const boxes=buttons.map(e=>({x:(parseFloat(e.style.left)-origin)/scale,w:parseFloat(e.style.width)/scale}));
 for(let i=0;i<boxes.length;i++){
  const {x,w}=boxes[i],l=x-w/2,r=x+w/2;
  for(const [left,right] of [[-345,-207],[-54,122],[190,238],[238,638]])assert.ok(r<=left||l>=right);
  for(const b of boxes.slice(i+1))assert.ok(r<=b.x-b.w/2||l>=b.x+b.w/2);
 }
});
test('WoW v251 cleanup preserves v250 compact and recovery codes byte-for-byte',()=>{
 const prior=fs.readFileSync(path.join(__dirname,'../companion/wow/releases/1.1.250.txt'),'utf8');
 const codes=s=>s.match(/!EUI_[A-Za-z0-9()]+/g);
 const cleaned=fs.readFileSync(path.join(__dirname,'../companion/wow/releases/1.1.251.txt'),'utf8');
 assert.deepEqual(codes(cleaned),codes(prior));
 for(const name of ['fullProfile','trackerOn']){
  const get=s=>s.split(name+"='!EUI_'+'")[1].split("'")[0];
  assert.equal(get(cleaned),get(prior));
 }
 assert.ok(!wowEdition.includes('const xpProfile=')&&!wowEdition.includes('const trackerOff='));
});

test('WoW missed pointerup after a native loot tap does not disable the next pointer-only camera swipe',()=>{
 for(const pointerFirst of [true,false]){
  const {touch,pointer,advance,axis,target,api}=wowCameraHarness();
  if(pointerFirst)pointer('pointerdown',100,100,1,target);
  touch('touchstart',100,100,4);
  if(!pointerFirst)pointer('pointerdown',100,100,1,target);
  advance(30);assert.ok(!touch('touchend',100,100,4).prevented);
  // Safari delivered touchend but omitted pointerup.
  advance(120);pointer('pointerdown',200,120,2,target);advance(16);
  assert.ok(pointer('pointermove',260,120,2,target).prevented);
  assert.ok(axis()[0]>0);assert.deepEqual(plain(api.read().find(Boolean).axes).slice(0,2),[0,0]);
  pointer('pointerup',260,120,2,target);assert.deepEqual(axis(),[0,0]);
 }
});
test('WoW lost pointer capture releases camera without needing a joystick tap',()=>{
 const {pointer,advance,axis,target}=wowCameraHarness();
 pointer('pointerdown',140,100,1,target);advance(16);
 assert.ok(pointer('pointermove',190,100,1,target).prevented);assert.ok(axis()[0]>0);
 pointer('lostpointercapture',190,100,1,target);assert.deepEqual(axis(),[0,0]);
 pointer('pointerdown',140,100,2,target);advance(16);
 assert.ok(pointer('pointermove',100,100,2,target).prevented);assert.ok(axis()[0]<0);
 pointer('pointerup',100,100,2,target);assert.deepEqual(axis(),[0,0]);
});

test('WoW pointer-only fallback abandons idle stale contacts after a missed release',()=>{
 const {pointer,advance,axis,target}=wowCameraHarness();
 pointer('pointerdown',120,100,1,target);advance(16);
 pointer('pointermove',165,100,1,target);assert.ok(axis()[0]>0);
 advance(300);assert.deepEqual(axis(),[0,0]);
 pointer('pointerdown',180,160,2,target);advance(16);
 assert.ok(pointer('pointermove',180,110,2,target).prevented);assert.ok(axis()[1]<0);
 pointer('pointerup',180,110,2,target);assert.deepEqual(axis(),[0,0]);
});
test('WoW camera setup is an explicit clipboard action and never injects movement or keyboard input',async()=>{
 const {window,byLabel,fire,keys,api}=playWow();
 let copied='';window.navigator.clipboard={writeText:async s=>{copied=s}};
 fire(byLabel('Copy camera fix'),'click');await new Promise(r=>setImmediate(r));
 assert.equal(copied,'/run SetCVar("GamePadCursorAutoEnable",0);SetCVar("GamePadCursorAutoDisableSticks",2)');
 assert.equal(keys.length,0);
 assert.deepEqual(plain(api.read().find(Boolean).axes),[0,0,0,0]);
});
test('WoW camera update keeps the EUI v34 codes byte-for-byte',()=>{
 const prior=fs.readFileSync(path.join(__dirname,'../companion/wow/releases/1.1.251.txt'),'utf8');
 const codes=s=>s.match(/!EUI_[A-Za-z0-9()]+|!EUI_'\+'[A-Za-z0-9()]+/g);
 assert.deepEqual(codes(fs.readFileSync(path.join(__dirname,'../companion/wow/releases/1.1.253.txt'),'utf8')),codes(prior));
});

test('v254 independently routes a held movement stick and a camera finger, including mixed touch events',()=>{
 const {api,byLabel,touchBatch,advance,axis,target}=wowCameraHarness(),stick=byLabel('Movement');
 const t=(identifier,x,y,target)=>({identifier,clientX:x,clientY:y,target});
 let a=t(21,380,210,stick),b=t(22,200,100,target);
 touchBatch('touchstart',[a],[a],stick);
 // Independently held stick remains owned when game finger begins.
 touchBatch('touchstart',[b],[a,b],target);advance(16);
 a=t(21,380,170,stick);b=t(22,250,100,target);
 touchBatch('touchmove',[a,b],[a,b],stick);
 assert.ok(api.read().find(Boolean).axes[1]<0);assert.ok(axis()[0]>0);
 touchBatch('touchend',[b],[a],target);assert.deepEqual(axis(),[0,0]);assert.ok(api.read().find(Boolean).axes[1]<0);
 touchBatch('touchend',[a],[],stick);assert.deepEqual(plain(api.read().find(Boolean).axes),[0,0,0,0]);
});
test('v254 bag footprint stays native while camera on free screen and movement remain available',()=>{
 const {api,byLabel,fire,touch,axis,advance}=wowCameraHarness();
 fire(byLabel('Toggle all bags'),'click');advance(110);
 assert.ok(byLabel('Direct slot 1').hidden);
 touch('touchstart',360,170);advance(20);assert.ok(!touch('touchmove',400,175).prevented);assert.deepEqual(axis(),[0,0]);touch('touchend',400,175);
 touch('touchstart',200,140);advance(20);assert.ok(touch('touchmove',240,100).prevented);assert.ok(axis()[0]>0&&axis()[1]<0);
 touch('touchend',240,100);assert.deepEqual(axis(),[0,0]);
 api.escapePress();advance(120);touch('touchstart',360,170);advance(20);assert.ok(touch('touchmove',410,170).prevented);touch('touchend',410,170);
});
test('v254 camera reclaims an orphaned move and releases cleanly after a native interaction',()=>{
 const {touch,advance,axis}=wowCameraHarness();
 touch('touchstart',170,140,1);touch('touchend',170,140,1);
 touch('touchmove',200,150,2);advance(20);touch('touchmove',244,150,2);assert.ok(axis()[0]>0);
 touch('touchcancel',244,150,2);assert.deepEqual(axis(),[0,0]);
});

test('v255 analysis is explicitly started, bounded, privacy-safe and stops collecting when finished',()=>{
 const {api,advance}=boot('wow',{},wowEdition);const a=api.analysis;
 assert.equal(a.running,false);a.mark('cameraClaims');assert.equal(a.report,null);
 assert.equal(a.start({width:500,height:300,precision:true,chat:'private',token:'secret',size:NaN}),true);
 assert.equal(a.start(),false);
 a.claim(25,false);a.claim(75,true);a.camera(true,false,true);
 a.mark('rightAttempts');a.mark('rightTimeouts');a.mark('secret');a.poll(true);advance(140);a.poll(true);
 a.stop();const r=plain(a.report);
 assert.equal(r.averageSwipeClaimMs,50);assert.equal(r.maxSwipeClaimMs,75);
 assert.equal(r.counts.cameraClaims,2);assert.equal(r.counts.pointerClaims,1);assert.equal(r.counts.cameraWhileMoving,1);
 assert.equal(r.counts.longActivePollGaps,1);assert.equal(r.maxActivePollGapMs,140);
 assert.equal(r.counts.secret,undefined);assert.deepEqual(r.settings,{width:500,height:300,precision:true});
 assert.ok(r.observations.some(s=>s.includes('100 ms')));assert.ok(r.observations.some(s=>s.includes('right-click')));
 a.mark('rightSent');assert.deepEqual(plain(a.report),r);
 a.clear();assert.equal(a.report,null);
 a.start();advance(900001);assert.equal(a.running,true);advance(900000);assert.equal(a.running,false);assert.equal(a.report.ended,'30-minute limit');assert.equal(a.report.elapsedSeconds,1800);
});
test('v255 in-game analysis reports real local camera and movement routing and copies only on request',async()=>{
 const h=wowCameraHarness();const {api,window,byLabel,fire,advance,touchBatch,target}=h;
 fire(byLabel('Touch settings'),'click');
 const start=byLabel('Start or stop gameplay analysis'),copy=byLabel('Copy gameplay analysis report');
 assert.ok(copy.hidden);assert.equal(api.analysis.running,false);
 let copied='';window.navigator.clipboard={writeText:async text=>{copied=text;}};
 fire(start,'click');assert.equal(api.analysis.running,true);
 const stick=byLabel('Movement'), t=(identifier,x,y,target)=>({identifier,clientX:x,clientY:y,target});
 let a=t(71,380,210,stick),b=t(72,200,100,target);
 touchBatch('touchstart',[a],[a],stick);touchBatch('touchstart',[b],[a,b],target);advance(16);
 a=t(71,380,170,stick);b=t(72,250,100,target);
 touchBatch('touchmove',[a,b],[a,b],stick);api.read();
 touchBatch('touchend',[b],[a],target);touchBatch('touchend',[a],[],stick);
 fire(byLabel('Toggle all bags'),'click');advance(110);fire(byLabel('Toggle all bags'),'click');advance(110);
 fire(byLabel('Touch settings'),'click');fire(start,'click');assert.equal(api.analysis.running,false);assert.equal(copied,'');
 assert.equal(api.analysis.report.counts.cameraClaims,1);assert.equal(api.analysis.report.counts.movementStarts,1);
 assert.equal(api.analysis.report.counts.cameraWhileMoving,1);assert.ok(api.analysis.report.counts.activePolls>=1);
 assert.equal(api.analysis.report.counts.bagsOpened,1);assert.equal(api.analysis.report.counts.bagsClosed,1);
 assert.equal(copy.hidden,false);fire(copy,'click');await new Promise(r=>setImmediate(r));
 assert.ok(copied.startsWith('Cloud Touch gameplay analysis'));
 const r=JSON.parse(copied.split('\n').slice(1).join('\n'));assert.equal(r.version,'1.1.257');assert.equal(r.schema,3);assert.ok(r.summary);
 window.navigator.clipboard.writeText=async()=>{throw Error('denied')};fire(copy,'click');await new Promise(r=>setImmediate(r));
 assert.equal(byLabel('Manual analysis report').value,copied);
 fire(byLabel('Clear gameplay analysis report'),'click');assert.equal(api.analysis.report,null);assert.equal(byLabel('Manual analysis report').value,'');assert.ok(copy.hidden);
});
test('v255 leaves EUI v35 compact, tracker and recovery strings byte-for-byte unchanged',()=>{
 const prior=fs.readFileSync(path.join(__dirname,'../companion/wow/releases/1.1.254.txt'),'utf8');
 const codes=s=>s.match(/!EUI_[A-Za-z0-9()]+|!EUI_'\+'[A-Za-z0-9()]+/g);
 assert.deepEqual(codes(wowEdition),codes(prior));
});

test('v256 diagnostic percentiles and speed-direction buckets use only aggregates',()=>{
 const {api}=boot('wow',{},wowEdition),a=api.analysis;
 a.start();
 for(const ms of [1,10,16,40,2001])a.claim(ms,false);
 a.camera(true,false,false,1,0,20,.1,0);
 a.camera(true,false,true,10,0,20,1,0);
 a.camera(false,false,true,0,-20,20,0,-1);
 a.camera(false,true,false,4,4,20,.4,.5);
 a.stop();const r=plain(a.report),d=r.cameraDetail.byDirectionAndSpeed;
 assert.equal(r.medianSwipeClaimMs,20);assert.equal(r.p95SwipeClaimMs,2000);
 assert.equal(r.maxSwipeClaimMs,2001);assert.equal(d.horizontal.slow.samples,1);
 assert.deepEqual(d.horizontal.fast,{samples:1,saturated:1,saturatedX:1,saturatedY:0});
 assert.deepEqual(d.vertical.flick,{samples:1,saturated:1,saturatedX:0,saturatedY:1});
 assert.equal(d.diagonal.medium.samples,1);
 assert.equal(Object.values(d).flatMap(Object.values).reduce((n,b)=>n+b.samples,0),r.counts.cameraSamples);
 assert.equal(r.claimHistogram,undefined);
 assert.equal(r.counts.cameraSaturated,2);
});
test('v256 observes real screen swipe output without an extra gain multiplication',()=>{
 const {api,touch,advance,axis}=wowCameraHarness();
 touch('touchstart',100,100);advance(20);touch('touchmove',108,100);
 assert.ok(Math.abs(axis()[0]-api.precisionVector(8,0,20)[0])<1e-10);
 touch('touchend',108,100);assert.deepEqual(axis(),[0,0]);
 touch('touchstart',100,100);advance(20);touch('touchmove',120,100);
 assert.equal(axis()[0],1);touch('touchend',120,100);assert.deepEqual(axis(),[0,0]);
});
test('v256 layout analysis separates resize sources, changes and input safety resets',()=>{
 const {api,advance}=boot('wow',{},wowEdition),a=api.analysis;
 const first={width:440,height:736,visualWidth:440,visualHeight:700};
 a.start(first);
 a.layoutReset('resize',first,false,false);
 a.visualResize({...first,visualHeight:680});
 a.layoutReset('resize',{...first,visualHeight:680},true,false);
 a.layoutReset('orientationchange',{width:736,height:440,visualWidth:736,visualHeight:440},true,true);
 a.layoutReset('untrusted',first,true,true);
 a.stop();const r=plain(a.report),l=r.layoutDetail;
 assert.equal(r.counts.layoutResets,3);assert.equal(l.resize,2);assert.equal(l.orientationchange,1);
 assert.equal(l.unchanged,1);assert.equal(l.resized,1);assert.equal(l.orientationChanged,1);
 assert.equal(l.windowGeometryChanges,1);assert.equal(l.visualGeometryChanges,2);assert.equal(l.visualOnlyResets,1);
 assert.equal(l.whileInputActive,2);assert.equal(l.whilePiP,1);assert.equal(l.visualViewportEvents,1);assert.equal(l.visualViewportChanges,1);
 assert.equal(l.initialOrientation,'portrait');assert.equal(l.lastObservedOrientation,'landscape');
});
test('v257 tracks controller state through actual power toggles and skips unchanged layout event',()=>{
 const {api,byLabel,fire,advance,emit}=mountedOverlay({},wowEdition);
 fire(byLabel('Start or stop gameplay analysis'),'click');
 // Start review while disabled, then connect.
 advance(1000);fire(byLabel('Connect controller'),'click');advance(3000);
 emit('resize');fire(byLabel('Disconnect controller'),'click');advance(2000);
 fire(byLabel('Connect controller'),'click');advance(4000);api.analysis.stop();
 const r=plain(api.analysis.report),c=r.controllerDetail;
 assert.equal(c.startConnected,false);assert.equal(c.endConnected,true);
 assert.equal(c.connectedSeconds,7);assert.equal(c.disconnectedSeconds,3);assert.equal(c.unknownSeconds,0);
 assert.equal(c.connections,2);assert.equal(c.disconnections,1);assert.equal(c.causes.manual,3);
 assert.equal(r.counts.layoutResets,0);assert.equal(r.layoutDetail.duplicateEventsSkipped,1);assert.equal(r.summary.controllerUptimePercent,70);
});
test('v256 archive preserves v255 and EUI codes byte-for-byte',()=>{
 const prior=fs.readFileSync(path.join(__dirname,'../companion/wow/releases/1.1.255.txt'),'utf8');
 const codes=s=>s.match(/!EUI_[A-Za-z0-9()]+|!EUI_'\+'[A-Za-z0-9()]+/g);
 assert.deepEqual(codes(wowEdition),codes(prior));
 assert.match(prior,/^\/\/ @version\s+1\.1\.255$/m);
});

test('v257 duplicate geometry events preserve live camera and movement; real resize releases both',()=>{
 const {api,byLabel,touchBatch,advance,axis,target,emit,setViewport}=wowCameraHarness();
 const stick=byLabel('Movement'),t=(identifier,x,y,target)=>({identifier,clientX:x,clientY:y,target});
 api.analysis.start({width:500,height:300});
 let a=t(81,380,210,stick),b=t(82,200,100,target);
 touchBatch('touchstart',[a],[a],stick);touchBatch('touchstart',[b],[a,b],target);advance(16);
 a=t(81,380,170,stick);b=t(82,250,100,target);touchBatch('touchmove',[a,b],[a,b],stick);
 assert.ok(api.read().find(Boolean).axes[1]<0);assert.ok(axis()[0]>0);
 emit('resize');emit('orientationchange');assert.ok(api.read().find(Boolean).axes[1]<0);assert.ok(axis()[0]>0);
 setViewport(520,300);emit('resize');assert.deepEqual(plain(api.read().find(Boolean).axes),[0,0,0,0]);
 emit('orientationchange');api.analysis.stop();const r=plain(api.analysis.report);
 assert.equal(r.counts.layoutResets,1);assert.equal(r.layoutDetail.events,4);
 assert.equal(r.layoutDetail.duplicateEventsSkipped,3);assert.equal(r.layoutDetail.duplicateWhileInputActive,2);
 assert.equal(r.layoutDetail.whileInputActive,1);assert.equal(r.summary.duplicateLayoutResetPercent,75);
});
test('v257 actual idle timer and resumed swipe preserve original output and classify quick resume',()=>{
 const {api,touch,advance,axis}=wowCameraHarness();api.analysis.start();
 touch('touchstart',100,100);advance(20);touch('touchmove',150,100);assert.equal(axis()[0],1);
 advance(50);assert.deepEqual(axis(),[0,0]);
 advance(20);touch('touchmove',200,100);assert.ok(axis()[0]>0);
 advance(50);touch('touchend',200,100);api.analysis.stop();
 const r=plain(api.analysis.report);assert.equal(r.counts.cameraIdleStops,2);assert.equal(r.cameraIdleDetail.quickResumes,1);assert.equal(r.cameraIdleDetail.endedNormally,1);
 assert.ok(r.cameraDetail.saturationRuns.any.totalMs>=50);
});
