// ==UserScript==
// @name         Cloud Touch — WoW Forever
// @namespace    local.cloudtouch.forever
// @version      1.1.250
// @description  Touch controls and EUI setup for WoW Forever on GeForce NOW.
// @match        https://play.geforcenow.com/*
// @match        https://*.geforcenow.com/*
// @run-at       document-start
// @inject-into  page
// @grant        none
// ==/UserScript==
(() => {
  'use strict';
  if (window.top !== window || window.__wowTouchLoaded) return;
  window.__wowTouchLoaded = true;
  // Experimental display-mode compatibility, scoped by the userscript @match.
  // Runs before the rest of the overlay and ideally before the site's startup.
  // Does not change Safari's actual display mode, browser identity or permissions.
  function installStandaloneHint(win) {
    const nav = win.navigator;
    const result = {original: nav.standalone === true, standalone: false, media: false};
    if (nav.standalone !== true) {
      try { Object.defineProperty(nav, 'standalone', {configurable:true, get:()=>true}); } catch (_) {}
      if (nav.standalone !== true) {
        try { Object.defineProperty(Object.getPrototypeOf(nav), 'standalone', {configurable:true, get:()=>true}); } catch (_) {}
      }
    }
    result.standalone = nav.standalone === true;
    if (typeof win.matchMedia === 'function') {
      const original = win.matchMedia;
      const modes = {'standalone':true, 'browser':false, 'fullscreen':false, 'minimal-ui':false, 'window-controls-overlay':false};
      const patched = function(query) {
        const mql = original.call(win, query);
        const match = /^\s*\(\s*display-mode\s*:\s*([a-z-]+)\s*\)\s*$/i.exec(String(query));
        if (!match) return mql;
        const mode = match[1].toLowerCase();
        if (!Object.prototype.hasOwnProperty.call(modes,mode)) return mql;
        try { Object.defineProperty(mql,'matches',{configurable:true,get:()=>modes[mode]}); } catch (_) {}
        return mql;
      };
      try { Object.defineProperty(win,'matchMedia',{configurable:true,writable:true,value:patched}); } catch (_) {}
      try { result.media = win.matchMedia('(display-mode: standalone)').matches === true && win.matchMedia('(display-mode: browser)').matches === false; } catch (_) {}
    }
    return result;
  }
  const standaloneHint = installStandaloneHint(window);
  // Passive GFN input framing verification, based on the public OpenNOW Web
  // inputProtocol.ts (revision 09b61b6b88ba53f73a090c74f9c294374e0e467a).
  // Independently check only exact, known mouse and gamepad envelope shapes.
  // No raw bytes, keyboard/text decoding, incoming traffic, SDP, credentials,
  // or additional outgoing packets. A match is not proof of server acceptance.
  function identifyInputFrame(data){
    let v;
    try{
      if(ArrayBuffer.isView(data))v=new DataView(data.buffer,data.byteOffset,data.byteLength);
      else if(data instanceof ArrayBuffer)v=new DataView(data);
      else return null;
      if(![28,36,38,54].includes(v.byteLength)||v.getUint8(0)!==0x23)return null;
      const marker=v.getUint8(9),size=v.byteLength;
      let offset,framing;
      if(marker===0x22&&(size===28||size===36)){offset=10;framing='single';}
      else if(marker===0x21&&size===38&&v.getUint16(10,false)===26){offset=12;framing='length-delimited';}
      else if(marker===0x26&&size===54&&v.getUint8(13)===0x21&&v.getUint16(14,false)===38){offset=16;framing='partially-reliable';}
      else return null;
      const opcode=v.getUint32(offset,true),length=size-offset;
      if(framing==='single'&&length===18&&(opcode===8||opcode===9)){
        const button=v.getUint8(offset+4);
        if(button<1||button>5||v.getUint8(offset+5)!==0||v.getUint32(offset+6,false)!==0)return null;
        return {kind:opcode===8?'mouse-down':'mouse-up',framing,button};
      }
      if(framing!=='partially-reliable'&&opcode===5&&length===26){
        const x=v.getUint16(offset+4,false),y=v.getUint16(offset+6,false),width=v.getUint16(offset+10,false),height=v.getUint16(offset+12,false);
        if(!width||!height||x>width||y>height||v.getUint16(offset+8,false)!==0||v.getUint32(offset+14,false)!==0)return null;
        return {kind:'mouse-absolute',framing,xy:[Math.round(100*x/width),Math.round(100*y/height)],extent:[width,height]};
      }
      if(framing==='partially-reliable'&&opcode===12&&length===38&&v.getUint16(offset+4,true)===26&&v.getUint16(offset+10,true)===20&&v.getUint16(offset+26,true)===85){
        return {kind:'gamepad-state',framing,xPressed:!!(v.getUint16(offset+12,true)&0x4000)};
      }
    }catch(_){}
    return null;
  }
  // Direct mouse action uses only a matching native left-release template
  // from the current gesture. No channel IDs, clocks or positions are guessed.
  function makeRightClickPair(data){
    const frame=identifyInputFrame(data);
    if(frame?.kind!=='mouse-up'||frame.button!==1||frame.framing!=='single')return null;
    const bytes=ArrayBuffer.isView(data)?new Uint8Array(data.buffer,data.byteOffset,data.byteLength):new Uint8Array(data);
    return [8,9].map(op=>{const out=bytes.slice(),v=new DataView(out.buffer);v.setUint32(10,op,true);v.setUint8(14,3);return out;});
  }
  // Use the native send-time session clock as the anchor. Each generated
  // button event receives a distinct timestamp in the same clock domain.
  function stampRightPacket(packet,elapsedMs){
    const v=new DataView(packet.buffer,packet.byteOffset,packet.byteLength);
    const outer=v.getBigUint64(1,false),inner=v.getBigUint64(20,false);
    const base=outer>inner?outer:inner;
    const stamp=base+BigInt(Math.max(1,Math.round(elapsedMs*1000)+1));
    if(stamp>0xffffffffffffffffn)throw Error('invalid mouse timestamp');
    v.setBigUint64(1,stamp,false);v.setBigUint64(20,stamp,false);
    return packet;
  }
  // Convert only explicitly armed single-finger touches; native input is
  // untouched when the toggle is off. Never translate a hold into a right click.
  function createWowRightBridge(clock,eligible,log,schedule=setTimeout,unschedule=clearTimeout,rightOffset=()=>[0,0]){
    const RELEASE_WINDOW=300,CLICK_MS=100;
    let g=null,pending=null,strictTailUntil=-Infinity;
    function releaseRight(reason){
      const p=pending;if(!p)return;pending=null;unschedule(p.timer);
      let up=false;const elapsed=Math.max(0,clock()-p.at);
      try{stampRightPacket(p.up,Math.max(.001,elapsed)+p.lag);p.send(p.up);up=true;}
      catch(_){try{p.send(p.up);up=true;}catch(_){}}
      p.report?.(up?'Click sent':'Release failed');
      log('direct-right-click',p.x,p.y,{downAccepted:true,upAccepted:up,replacedNativeLeft:true,pulseMs:Math.round(elapsed),releaseReason:reason,freshTimestamps:true});
    }
    function clearGesture(reason){
      const h=g;g=null;if(!h)return;unschedule(h.timer);
      if(!h.blocked&&!h.clicked)h.report?.(reason.includes('timeout')?'Timed out':'Click canceled');
    }
    function blockStrict(){if(!g||g.blocked)return;g.blocked=true;g.report?.('Click canceled');}
    function cancel(newTouch=false){
      if(g)strictTailUntil=clock()+RELEASE_WINDOW;
      clearGesture('cancel');releaseRight('cancel');
      if(newTouch)strictTailUntil=-Infinity;
    }
    function begin(id,x,y,bounds,report=null){
      cancel(true);if(!eligible()||!bounds||![x,y,bounds.left,bounds.top,bounds.width,bounds.height].every(Number.isFinite)||bounds.width<=0||bounds.height<=0)return;
      g={id,x,y,report,at:clock(),dc:null,position:false,down:null,send:null,released:null,timer:null};
    }
    function end(id,x,y,normal=true){
      const h=g;if(!h||h.id!==id||h.released!==null)return;
      if(!normal||!eligible()){cancel();return;}
      if(h.blocked||h.clicked){strictTailUntil=clock()+RELEASE_WINDOW;g=null;unschedule(h.timer);return;}
      h.released=clock();h.timer=schedule(()=>{if(g===h){strictTailUntil=clock()+RELEASE_WINDOW;clearGesture('release-window-timeout');}},RELEASE_WINDOW+1);
      if(h.position&&h.earlyUp&&h.down)finishRight(h,h.earlyUp,h.send,Math.max(0,clock()-h.earlyUpAt));
    }
    function observe(dc,frame,data,send){
      const now=clock();
      if(!g)return now<=strictTailUntil&&(frame?.kind==='mouse-absolute'||(frame?.button===1&&(frame.kind==='mouse-down'||frame.kind==='mouse-up')));
        const h=g;
        if(frame?.kind==='gamepad-state')return false;
        if(!eligible()||(h.released!==null&&now-h.released>RELEASE_WINDOW)){
          cancel();return frame?.button===1&&(frame.kind==='mouse-down'||frame.kind==='mouse-up');
        }
        if(frame?.kind==='mouse-absolute'){
          if(h.blocked||h.clicked)return true;
          if(h.dc&&h.dc!==dc){blockStrict('different-channel');return true;}
          h.dc=dc;
          if(h.position)return true;
          // GFN's native coordinate is authoritative: Safari's video/canvas
          // rectangle can differ from the transport's letterboxed input region.
          // Only an explicitly selected calibration offset changes that packet.
          const bytes=ArrayBuffer.isView(data)?new Uint8Array(data.buffer,data.byteOffset,data.byteLength):new Uint8Array(data);
          const packet=bytes.slice(),v=new DataView(packet.buffer);
          const offset=frame.framing==='single'?10:12;
          const [w,z]=frame.extent,[ox,oy]=rightOffset();
          const correction=(value,extent,adj)=>Math.max(0,Math.min(extent,Math.round(value+extent*Math.max(-8,Math.min(8,Number(adj)||0))/100)));
          v.setUint16(offset+4,correction(v.getUint16(offset+4,false),w,ox),false);
          v.setUint16(offset+6,correction(v.getUint16(offset+6,false),z,oy),false);
          try{send(packet);h.position=true;}catch(_){blockStrict('position-failed');}
          if(h.position&&h.earlyUp&&h.down&&!pending)finishRight(h,h.earlyUp,h.send,Math.max(0,now-h.earlyUpAt));
          return true;
        }
        if(frame?.button!==1||!['mouse-down','mouse-up'].includes(frame.kind))return false;
        // No left event can escape from a recognized explicit right-click gesture.
        if(h.blocked||h.clicked)return true;
        if(h.dc&&h.dc!==dc){blockStrict('different-channel');return true;}
        h.dc=dc;
        const bytes=ArrayBuffer.isView(data)?new Uint8Array(data.buffer,data.byteOffset,data.byteLength):new Uint8Array(data);
        if(frame.kind==='mouse-down'){
          if(!h.down){h.down=bytes.slice();h.send=send;}
          if(h.position&&h.earlyUp&&!pending)finishRight(h,h.earlyUp,send,Math.max(0,now-h.earlyUpAt));
          return true;
        }
        if(!h.down||!h.position||pending){
          if(!h.earlyUp){h.earlyUp=bytes.slice();h.earlyUpAt=now;h.send=send;}
          return true;
        }
        return finishRight(h,data,send,0);
    }
    function finishRight(h,data,send,lag){
      const pair=makeRightClickPair(data);if(!pair){blockStrict('invalid-template');return true;}
      const at=clock();
      try{send(stampRightPacket(pair[0],lag));}
      catch(_){blockStrict('right-down-failed');return true;}
      h.clicked=true;if(h.released!==null){g=null;unschedule(h.timer);strictTailUntil=clock()+RELEASE_WINDOW;}
      pending={report:h.report,up:pair[1],send,at,lag,x:h.x,y:h.y,timer:null};
      log('direct-right-down',h.x,h.y,{downAccepted:true,targetPulseMs:CLICK_MS,replacedNativeLeft:true});
      pending.timer=schedule(()=>releaseRight('timer'),CLICK_MS);
      return true;
    }
    return {begin,end,cancel,observe};
  }
  // Track only locally created channels needed by explicit right-click mode.
  function installRtcProbe(win){
    const local=new WeakSet();
    let mouseObserver=null;
    function hook(proto,name,wrap){
      try{if(!proto)return false;const original=proto[name];if(typeof original!=='function')return false;
        const descriptor=Object.getOwnPropertyDescriptor(proto,name);
        const patched=wrap(original);
        Object.defineProperty(proto,name,descriptor?{...descriptor,value:patched}:{configurable:true,writable:true,value:patched});
        return proto[name]===patched;
      }catch(_){return false;}
    }
    try{
      const pc=win.RTCPeerConnection?.prototype||win.webkitRTCPeerConnection?.prototype;
      hook(pc,'createDataChannel',original=>function(...args){
        const dc=Reflect.apply(original,this,args);
        if(dc&&typeof dc==='object')local.add(dc);
        return dc;
      });
      hook(win.RTCDataChannel?.prototype,'send',original=>function(...args){
        const dc=this;
        const transmit=packet=>Reflect.apply(original,dc,[packet]);
        try{
          if(mouseObserver&&local.has(dc)&&dc.ordered===true&&dc.maxPacketLifeTime===null&&dc.maxRetransmits===null&&dc.label!=='cursor_channel'&&dc.readyState==='open'){
            const frame=identifyInputFrame(args[0]);
            if(mouseObserver(dc,frame,args[0],transmit)===true)return undefined;
          }
        }catch(_){}
        // Preserve original call arguments and native result/error.
        return Reflect.apply(original,dc,args);
      });
    }catch(_){}
    return {setMouseObserver(fn){mouseObserver=typeof fn==='function'?fn:null;}};
  }
  const rtcProbe=installRtcProbe(window);
  const version='1.1.250';
  const key='cloudtouch-wow-only-v1';
  const defaults = {screenTurnGain:1.65,thumbX:0,thumbY:0,thumbScale:.96,ctUtilities:true,size:1,opacity:.55,axisMode:'snapshot',positions:{},cameraMode:'screen',cameraOrigin:'floating',moveOrigin:'floating',sensitivity:2.2,swipeGain:2.2,swipeStop:35,swipeJitter:.7,deadzone:.06,curve:'linear',moveCurve:'linear',moveTravel:.34,invertX:false,invertY:false,isolateSticks:true,adaptiveCamera:true,lightweight:false,autoRunButton:true,leftHanded:false,fadeControls:false,verticalRatio:.8,wowSwipeThreshold:4,rightOffsetX:0,rightOffsetY:0,rightClickMarker:false,wowMouseSlop:8,wowMoveSize:1,wowJumpSize:1,wowSteerRun:true,wowPrecision:true,wowHorizontalAssist:true,wowInteract:true,wowInteractBinding:"2",thumbDirect:true,zoneLayout:{},thumbKeys:{},thumbOff:{},thumbGuide:false,controlScales:{}};
  const phone={thumbScale:.96,thumbX:0,thumbY:0};
  const settings={...defaults,...phone};
  try{
    const saved=JSON.parse(localStorage.getItem(key)||'null');
    const data=saved||JSON.parse(localStorage.getItem('wow-touch-settings-v7')||'{}');
    for(const k of Object.keys(defaults)){
      if(data[k]!==undefined&&(saved||!['cameraMode','wowSteerRun','thumbScale','thumbGuide'].includes(k)))settings[k]=data[k];
    }
  }catch{}
  sanitizePositions(settings);
  for(const id of Object.keys(settings.positions))if(!['move','look','jump','interact'].includes(id))delete settings.positions[id];
  for(const id of Object.keys(settings.controlScales))if(!['move','look','jump','interact'].includes(id))delete settings.controlScales[id];
  for(const [id,pos] of Object.entries({move:[11,78],jump:[94,77],interact:[94,59]})){
    settings.positions[id]??=pos;
    settings.controlScales[id]??=id==='move'?1.1:1;
  }

  

  const profile='wow';
  const isWoW=()=>true;

  function sanitizePositions(next){if(!next.controlScales||typeof next.controlScales!=='object'||Array.isArray(next.controlScales))next.controlScales={};else next.controlScales=Object.fromEntries(Object.entries(next.controlScales).filter(([id,v])=>typeof v==='number'&&Number.isFinite(v)&&v>=.6&&v<=1.6));next.opacity=typeof next.opacity==='number'&&Number.isFinite(next.opacity)?Math.max(.2,Math.min(1,next.opacity)):.55;next.size=typeof next.size==='number'&&Number.isFinite(next.size)?Math.max(.65,Math.min(1.4,next.size)):1;if(!next.positions||typeof next.positions!=='object'||Array.isArray(next.positions))next.positions={};else next.positions=Object.fromEntries(Object.entries(next.positions).filter(([id,v])=>Array.isArray(v)&&v.length===2&&v.every(Number.isFinite)));return next;}
  const save=()=>{try{localStorage.setItem(key,JSON.stringify(settings));}catch{}};

  save();
  window.addEventListener('pagehide',save);
  let buttons = Array.from({length:17}, () => ({pressed:false,touched:false,value:0}));
  let axes = [0,0,0,0];
  let stamp = performance.now(), enabled = false, installed = false, edit = false, visible = false;
  let slot = 0, root, hud, status, panel;
  let fadeDeadline=0;let autoRunning=false, autoButton, fadeTimer;
  const canControl=()=>!document.hidden&&!nativeSurfaceMode()&&((enabled&&visible&&(!panel||panel.hidden)));

  function latestChangedTouch(ev,id){const ts=ev.changedTouches||[];for(let i=ts.length-1;i>=0;i--)if(ts[i]&&ts[i].identifier===id)return ts[i];return null;}
  const native = typeof navigator.getGamepads === 'function' ? navigator.getGamepads.bind(navigator) : () => [];
  function normalizeLiveAxes(){for(let i=0;i<axes.length;i++)axes[i]=Number.isFinite(axes[i])?Math.max(-1,Math.min(1,axes[i])):0;return axes;}
  const pad = {id:'Xbox 360 Controller (XInput STANDARD GAMEPAD)', mapping:'standard', get index(){return slot;}, get connected(){return enabled;}, get timestamp(){return stamp;}, get axes(){return (edit||document.hidden||nativeSurfaceMode()||(panel&&!panel.hidden))?[0,0,0,0]:settings.axisMode==='live'?normalizeLiveAxes():axes.map(v=>Number.isFinite(v)?Math.max(-1,Math.min(1,v)):0);}, get buttons(){return (edit||document.hidden||nativeSurfaceMode()||(panel&&!panel.hidden))?Array.from({length:17},()=>({pressed:false,touched:false,value:0})):settings.axisMode==='live'?buttons:buttons.map(b=>({...b}));}, vibrationActuator:null, hapticActuators:[]};
  const read = () => {
    let out; try {out = Array.from(native() || []);} catch (_) {out=[];}
    if (!enabled) return out;

    while(out.length<4) out.push(null);
    if (out[slot]) {const free=out.findIndex(x=>!x); slot=free<0?out.length:free;}

    out[slot]=settings.axisMode==='fresh'?{...pad,axes:pad.axes.slice(),buttons:pad.buttons.map(b=>({...b}))}:pad;
    return out;
  };
  try { Object.defineProperty(Navigator.prototype,'getGamepads',{configurable:true,writable:true,value:read}); installed=navigator.getGamepads===read; } catch (_) {}
  if (!installed) try {Object.defineProperty(navigator,'getGamepads',{configurable:true,value:read}); installed=navigator.getGamepads===read;} catch (_) {}
  const change = () => {stamp=performance.now();};
  function btn(i,v){ if(!Number.isInteger(i)||i<0||i>=buttons.length)return;v=Number.isFinite(v)?Math.max(0,Math.min(1,v)):0; buttons[i].value=v; buttons[i].pressed=v>.5; buttons[i].touched=v>0; change(); }
  const active=new Map(),pendingDigitalReleases=new Map();
  function cancelDigitalRelease(i){const timer=pendingDigitalReleases.get(i);if(timer!==undefined){clearTimeout(timer);pendingDigitalReleases.delete(i);}}
  function releaseDigital(i,started,normal){cancelDigitalRelease(i);const delay=normal?Math.max(0,wowNum('minimumTapMs',0,0,120)-(performance.now()-started)):0;if(!delay){btn(i,0);return;}pendingDigitalReleases.set(i,setTimeout(()=>{pendingDigitalReleases.delete(i);btn(i,0);},delay));}
  let closeUtilities=()=>{},syncUtilities=()=>{};
  let rightMode=false,useButton,useResult,resultTimer,useSession=0,openPanel='',cancelZoneDrag=()=>{};
  const itemContext=()=>openPanel==='B';
  function feedback(msg){
    if(!useResult)return;
    clearTimeout(resultTimer);useResult.textContent=msg;useResult.hidden=!msg;
    if(msg)resultTimer=setTimeout(()=>{useResult.hidden=true;},1400);
  }
  function armUse(on){
    useSession++;rightMode=on;feedback('');
    useButton?.setAttribute('aria-pressed',String(on));
    if(useButton)useButton.title=on?'Right-click on · tap to turn off':'Toggle right-click for items';
  }
  function inventoryTap(t,b){
    const session=useSession;
    markRightTouch(t.clientX,t.clientY);
    wowRightBridge.begin(t.identifier,t.clientX,t.clientY,b,msg=>{
      if(session===useSession&&rightMode)feedback(msg);
    });
  }
  function switchPanel(key){
    armUse(false);
    openPanel=key;
    if(key){stopAuto();for(const end of [...active.values()])if(end.isMove)end(false);}
    if(itemContext()){
      for(const id of ['jump','interact']){
        const held=nodes.get(id)?.dataset.hold;
        if(held!=null)active.get(Number(held))?.();
      }
    }
    wowRightBridge.cancel();
    if(hud)layout();
  }
  // Follow physical bag shortcuts without counting our own synthetic key presses twice.
  window.addEventListener('keydown',ev=>{
    if(!ev.isTrusted||ev.repeat||ev.isComposing||ev.altKey||ev.ctrlKey||ev.metaKey||ev.shiftKey||edit||!canControl())return;
    if(ev.target?.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(ev.target?.tagName))return;
    if(ev.code==='KeyB')switchPanel(openPanel==='B'?'':'B');
    else if(ev.code==='Escape'&&(openPanel||rightMode))switchPanel('');
  },true);
  function inventoryBlocked(id){
    return (itemContext()||rightMode)&&!edit&&(id==='jump'||id==='interact');
  }
  function reset(reason='manual'){const wasRight=rightMode;armUse(false);closeUtilities();cancelZoneDrag();if(openPanel&&['settings','disconnect','manual'].includes(reason))switchPanel('');for(const up of [...keyOwners.values()])up(); for(const i of pendingDigitalReleases.keys())cancelDigitalRelease(i);wowRightBridge.cancel();clearWowGuard();   clearScreenGesture(); stopAuto(); for(const release of active.values()) release(); active.clear();  axes.fill(0); for(let i=0;i<17;i++)btn(i,0); change();if(wasRight&&hud)layout(); }
  function paintAuto(){
    nodes.get('move')?.classList?.toggle('run-locked',autoRunning);
    if(autoButton){
      setIcon(autoButton,autoRunning?'runPause':'run','Toggle auto-run');
      autoButton.setAttribute('aria-pressed',String(autoRunning));
      autoButton.title=autoRunning?'Stop auto-run':'Start auto-run';
    }
  }
  function startAuto(){autoRunning=true;axes[0]=0;axes[1]=-1;change();paintAuto();wake();}
  function stopAuto(){if(!autoRunning)return;autoRunning=false;axes[0]=axes[1]=0;change();paintAuto();}
  function toggleAuto(){
    if(!canControl()||edit||openPanel||rightMode||!settings.autoRunButton)return;
    const run=!autoRunning;
    for(const end of [...active.values()])if(end.isMove)end(false);
    if(run)startAuto();else stopAuto();
  }
  function announce(type){try {window.dispatchEvent(new GamepadEvent(type,{gamepad:pad}));} catch (_) {const e=new Event(type); Object.defineProperty(e,'gamepad',{value:pad}); window.dispatchEvent(e);} }
  function toggle(on){ if (!installed || enabled===on) return; reset(on?'connect':'disconnect'); enabled=on; if(on){let real=[];try{real=Array.from(native()||[]);}catch(_){} slot=real.findIndex(x=>!x);if(slot<0)slot=real.length;} announce(on?'gamepadconnected':'gamepaddisconnected'); update(); }
  const fadingEnabled=()=>settings.fadeControls;
  function wake(){if(!hud||!fadingEnabled())return;hud.classList.remove('idle');fadeDeadline=performance.now()+1800;if(fadeTimer)return;fadeTimer=setTimeout(function fade(){fadeTimer=null;const remaining=fadeDeadline-performance.now();if(remaining>0||active.size||autoRunning){fadeTimer=setTimeout(fade,Math.max(100,remaining>0?remaining:500));return;}hud.classList.add('idle');},1800);}

  function update(){if(status)status.textContent=!installed?'Controller unavailable':enabled?'Connected':'Disconnected';}
  window.addEventListener('orientationchange',reset);window.addEventListener('blur',reset);window.addEventListener('pagehide',reset);document.addEventListener('visibilitychange',()=>{if(document.hidden)reset('hidden');});
  function make(tag,cls,txt){const e=document.createElement(tag);if(cls)e.className=cls;if(txt!==undefined)e.textContent=txt;return e;}
  function action(txt,fn){const e=make('button','menu',txt);e.type='button';e.addEventListener('click',fn);return e;}
  // Original action bar is never duplicated. Only actual overlay controls intercept taps.
  const wow=[['move','stick','Movement',11,79,88],['look','stick','Camera',80,55,88],['jump',0,'Jump',76,76,44],['interact','interact','Interact',88,65,46,'interact']];

  const thumbBinding=i=>{const k=settings.thumbKeys?.[i];return typeof k==='string'&&k.length===1&&keysAllowed.includes(k)?k:(i<12?keysAllowed[i]:i===12?'F':'G');};
  function keyImport(){
    const keys=Array.from({length:14},(_,i)=>thumbBinding(i)).join('');
    // Don't silently overwrite an essential utility key or duplicate a slot.
    if(new Set(keys).size!==14||/[BCPNLMOWASDQE]/.test(keys))return null;
    return '/run if InCombatLockdown()then return end local k="'+keys+'" for i=1,14 do if not SetBinding(k:sub(i,i),i<13 and "ACTIONBUTTON"..i or "MULTIACTIONBAR1BUTTON"..(i-12))then print("Binding failed",i)return end end SaveBindings(GetCurrentBindingSet())';
  }
  const menuImport='/run local i=0 for v in ("OPENALLBAGS TOGGLECHARACTER0 TOGGLESPELLBOOK TOGGLETALENTS TOGGLEQUESTLOG TOGGLEWORLDMAP TOGGLESOCIAL"):gmatch("%S+")do i=i+1 if not SetBinding(("BCPNLMO"):sub(i,i),v)then return end end SaveBindings(GetCurrentBindingSet())';
  const keysAllowed='1234567890-=ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  function spellOutline([,color,d]){
    return '<svg class="spell-outline" aria-hidden="true" viewBox="0 0 32 32" fill="none" stroke="'+color+'" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><path d="'+d+'"/></svg>';
  }
  const keyOwners=new Map();
  function emitKey(target,key,type){
    const esc=key==='Escape',code=esc?'Escape':key==='-'?'Minus':key==='='?'Equal':(/[0-9]/.test(key)?'Digit':'Key')+key;
    const n=esc?27:key==='-'?189:key==='='?187:key.charCodeAt(0);
    const ev=new window.KeyboardEvent(type,{key:esc?key:key.toLowerCase(),code,bubbles:true,composed:true,cancelable:true,keyCode:n,which:n});
    for(const name of ['keyCode','which'])if(ev[name]!==n)try{Object.defineProperty(ev,name,{value:n});}catch(_){}
    target.dispatchEvent(ev);
  }
  function keyPress(key){
    const focus=document.activeElement;
    const input=focus?.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(focus?.tagName);
    const target=(!focus||focus===root||focus===document.body||(key==='Escape'&&input))?(Array.from(document.querySelectorAll('video')).find(v=>v.clientWidth>=innerWidth*.45&&!v.paused)||document.body):focus;
    if(!target||(key!=='Escape'&&(input||target.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)))||!window.KeyboardEvent||keyOwners.has(key))return ()=>{};
    let timer;
    const up=()=>{if(keyOwners.get(key)!==up)return;clearTimeout(timer);keyOwners.delete(key);emitKey(target,key,'keyup');};
    keyOwners.set(key,up);emitKey(target,key,'keydown');
    return (pulse,ms=85)=>{if(pulse)timer=setTimeout(up,ms);else up();};
  }
  function escapePress(){
    // Each accepted tap sends one complete pulse independent of touch release.
    keyOwners.get('Escape')?.();
    if(openPanel||rightMode)switchPanel('');
    closeUtilities();
    stopAuto();
    keyPress('Escape')(true,110);
  }
  let config;

  function resetIndividualLayout(id){if(!config.some(c=>c[0]===id))return false;delete settings.positions[id];if(settings.controlScales&&typeof settings.controlScales==='object')delete settings.controlScales[id];return true;}
  const oldWarriorPositions={jump:[94,84,94,77],interact:[94,65,94,59]};
  function displayPosition(id,x,y){
    let p=settings.positions[id]||[x,y];
    // Upgrade just the previous preset defaults. Keep individually dragged controls.
    if(profile==='wow'){
      const old=oldWarriorPositions[id];
      if(old&&old[0]===p[0]&&old[1]===p[1])p=old.slice(2);
      if(id==="jump"&&p[0]===94&&p[1]===77)p=[94,59];
      if(id==="interact"&&p[0]===94&&p[1]===59)p=[94,44];
    }return isWoW()&&settings.leftHanded?[100-p[0],p[1]]:p;}
  function setIndividualPosition(id,x,y){if(!config.some(c=>c[0]===id)||![x,y].every(Number.isFinite)||x<3||x>97||y<6||y>94)return false;settings.positions={...settings.positions,[id]:[isWoW()&&settings.leftHanded?100-x:x,y]};return true;}
  function setIndividualScale(id,n){if(!config.some(c=>c[0]===id)||typeof n!=='number'||!Number.isFinite(n)||n<.6||n>1.6)return false;settings.controlScales={...settings.controlScales,[id]:n};return true;}
  function controlScale(id){const n=settings.controlScales?.[id];return typeof n==='number'&&Number.isFinite(n)?Math.max(.6,Math.min(1.6,n)):1;}
  function activeConfig(){return wow;}

  function nativeSurfaceMode(){return !visible;}
  config=activeConfig();
  const nodes=new Map();
  const icons={
    jump:'<path d="M4 19h16M12 16V4m-5 5 5-5 5 5"/>',
    run:'<circle cx="15" cy="4" r="2"/><path d="m7 11 5-4 4 4 4 1M12 8l-3 6 5 3 2 5M9 14l-5 4H2"/>',
    stop:'<rect x="6" y="6" width="12" height="12" rx="1" fill="currentColor"/>',
    runPause:'<path d="M9 5v14M15 5v14"/>',
    gear:'<path d="M10 3h4l1 3 3 1 3 3v4l-3 1-1 3-3 3h-4l-1-3-3-1-3-3v-4l3-1 1-3z"/><circle cx="12" cy="12" r="3"/>',
    eye:'<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    hidden:'<path d="m3 3 18 18M3 12s3-5 7-6m5 0c4 1 7 6 7 6s-2 3-5 5M7 17c-3-2-5-5-5-5"/>',
    power:'<path d="M12 2v10M6 5a9 9 0 1 0 12 0"/>',
    close:'<path d="m6 6 12 12M18 6 6 18"/>',
    edit:'<path d="M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3"/>',
    drag:'<path d="M8 13V5a2 2 0 0 1 4 0v6-1a2 2 0 0 1 4 0v1a2 2 0 0 1 4 0v5c0 4-3 6-6 6h-1c-3 0-5-2-7-5l-3-4a2 2 0 0 1 3-2l2 2Z"/>',
    reset:'<path d="M3 10a9 9 0 1 1 2 8M3 4v6h6"/>',
    check:'<path d="m5 12 5 5L20 7"/>',
    expand:'<path d="M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6"/>',
    collapse:'<path d="M3 9h6V3m12 6h-6V3M9 21v-6H3m12 6v-6h6"/>',
    interact:'<path d="M4 12h16M12 4v16M8 8l4-4 4 4M8 16l4 4 4-4"/><circle cx="12" cy="12" r="3" fill="currentColor"/>',
    mouseleft:'<rect x="5" y="2" width="14" height="20" rx="6"/><path d="M12 2v8M5 10h14"/><path d="M6 9V7q0-4 5-4v6Z" fill="currentColor"/>',
    mouseright:'<rect x="5" y="2" width="14" height="20" rx="6"/><path d="M12 2v8M5 10h14"/><path d="M18 9V7q0-4-5-4v6Z" fill="currentColor"/>',
    ctWing:'<path d="M2 21C7 17 5 11 12 8Q20 5 22 3Q22 10 15 11Q19 11 20 10Q19 15 13 15L17 15Q14 20 9 19Q6 18 2 21Z"/>',
    ctSpark:'<path d="M7 3H6Q3 3 3 6V7M17 3H18Q21 3 21 6V7M21 17V18Q21 21 18 21H17M7 21H6Q3 21 3 18V17M12 6Q13.5 10.5 17 12Q13.5 13.5 12 18Q10.5 13.5 7 12Q10.5 10.5 12 6Z"/>',
    compass:'<path d="M12 2l2 7 8 3-8 2-2 8-2-8-8-2 8-3z"/>'
  };
  Object.assign(icons,{
    fire:'<circle cx="12" cy="12" r="8"/><path d="M12 2v5m0 10v5M2 12h5m10 0h5"/><circle cx="12" cy="12" r="2" fill="currentColor"/>',
    aim:'<circle cx="12" cy="12" r="9"/><path d="M12 5v14M5 12h14"/>', hand:'<path d="M8 13V5a2 2 0 0 1 4 0v7l3-2 5 3v4a5 5 0 0 1-5 5h-3l-6-7a2 2 0 0 1 2-2z"/>',
    crouch:'<circle cx="14" cy="5" r="2"/><path d="m6 15 5-6 5 4 5 1M11 10l-1 7 6 2H6"/>', grenade:'<rect x="7" y="8" width="10" height="13" rx="5"/><path d="M10 8V4h4v4m0-4 5-1"/>',
    scan:'<path d="M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6M6 12h12"/>', sword:'<path d="M5 19 19 5l2-2-1 6L9 20M3 15l6 6m-5 0 2-2"/>', heavy:'<path d="m3 21 11-11m-7-1 8-6 6 6-6 8z"/>', dodge:'<path d="M5 18l7-7m-7 0h7v7M13 6h8m-4-4 4 4-4 4"/>',
    shield:'<path d="m12 2 9 4v7c0 4-5 8-9 10-4-2-9-6-9-10V6z"/>',magic:'<path d="m12 2 2 7 8 3-8 2-2 8-2-8-8-2 8-3z"/>', grid:'<path d="M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z"/>', potion:'<path d="M9 3h6m-5 0v7l-5 7a3 3 0 0 0 3 4h8a3 3 0 0 0 3-4l-5-7V3M7 15h10"/>',horse:'<path d="M5 20h14v-4l-5-5 3-4-3-4-2 4-5 2-3 5 4 2 3-3"/>',menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',pause:'<path d="M9 5v14M15 5v14"/>',up:'<path d="m5 15 7-7 7 7"/>',down:'<path d="m5 9 7 7 7-7"/>',left:'<path d="m15 5-7 7 7 7"/>',right:'<path d="m9 5 7 7-7 7"/>',
    flag:'<path d="M5 22V3l7 2 7-2v12l-7 2-7-2"/>',
    heal:'<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/>',
    car:'<path d="m5 7 2-4h10l2 4 2 4v8h-3v-3H6v3H3v-8l2-4zm0 1h14M3 12h18"/><circle cx="7" cy="13" r="1"/><circle cx="17" cy="13" r="1"/>',
    steeringwheel:'<circle cx="12" cy="12" r="9.2" stroke-width="2.6"/><path d="M3.5 9.5 9 11m6 0 5.5-1.5M10.4 14l-.9 6.2m4.1-6.2.9 6.2M11 2.8h2" stroke-width="2.1"/><circle cx="12" cy="12" r="3.1" fill="#233a47" stroke-width="1.4"/>',
    pedal:'<path d="m8 3 9 3-2 15-9-3zM9 8l5 2m-6 2 5 2m-6 2 5 2"/>',
    brake:'<circle cx="12" cy="12" r="9"/><path d="M9 7h6v10H9zM2 7v10m20-10v10"/>',
    exit:'<path d="M11 3H4v20h7m-1-9h11m-4-4 4 4-4 4"/>',
    horn:'<path d="M3 10h5l9-5v14l-9-5H3zM20 8l2-2m-2 10 2 2"/>',
    radio:'<rect x="3" y="8" width="18" height="12" rx="2"/><path d="m5 8 13-5M14 12h4m-4 4h4"/><circle cx="8" cy="14" r="2"/>',
    camera:'<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3"/>',
    profiles:'<path d="M3 7h18m-4-4 4 4-4 4M21 17H3m4-4-4 4 4 4"/>'
  });
  for(const name of ['A','B','X','Y','LB','RB','LT','RT','LS','RS'])icons[name]=`<text x="12" y="16" text-anchor="middle" fill="currentColor" stroke="none" font-size="${name.length===1?16:12}" font-weight="bold">${name}</text>`;
  function setIcon(e,name,label){if(e.dataset.icon===name&&e.getAttribute('aria-label')===label)return;e.dataset.icon=name;e.innerHTML=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;e.setAttribute('aria-label',label);e.title=label;}
  const hudCenter=(dim,pos,size)=>Math.max(size/2,Math.min(dim-size/2,pos*dim/100));
  function controlOverlaps(rows){const out=[];for(let i=0;i<rows.length;i++){const a=rows[i];if(a.hidden||![a.x,a.y,a.w,a.h].every(Number.isFinite)||a.w<=0||a.h<=0)continue;for(const b of rows.slice(i+1)){if(b.hidden||![b.x,b.y,b.w,b.h].every(Number.isFinite)||b.w<=0||b.h<=0)continue;if(Math.abs(a.x-b.x)<(a.w+b.w)/2&&Math.abs(a.y-b.y)<(a.h+b.h)/2)out.push([a.id,b.id]);}}return out;}
  let layoutWarning=null;
  function layout(){
    const r=hud.getBoundingClientRect(),geometry=[];
    for(const [id,,,x,y,w] of config){
      const e=nodes.get(id),pos=displayPosition(id,x,y);
      if(!e)continue;
      e.classList.toggle('ct-quiet',['move','jump','interact'].includes(id));
      e.classList.toggle('ct-edge',['jump','interact'].includes(id));
      if(id==='jump'||id==='interact')setIcon(e,id==='jump'?'ctWing':'ctSpark',id==='jump'?'Jump':'Interact');
      if(id==='move'){e.setAttribute('aria-label','Movement');e.classList.add('movement-stick');}
      const individual=id==='move'?wowNum('wowMoveSize',1,.65,1.5):id==='jump'?wowNum('wowJumpSize',1,.65,1.5):1;
      const nominal=Math.min(w*settings.size*individual,r.height*((id==='move'||id==='look')?.25:.145));
      const size=Math.min(r.width||Infinity,r.height||Infinity,nominal*controlScale(id));
      const xp=r.width?hudCenter(r.width,pos[0],size):0,yp=r.height?hudCenter(r.height,pos[1],size):0;
      e.hidden=id==='look'&&!['swipe','joystick'].includes(settings.cameraMode)||id==='interact'&&!settings.wowInteract&&!edit||inventoryBlocked(id);
      if(id==='look')e.classList.toggle('swipe',settings.cameraMode==='swipe');
      e.style.left=r.width?xp+'px':pos[0]+'%';e.style.top=r.height?yp+'px':pos[1]+'%';
      e.style.width=e.style.height=size+'px';e.style.opacity=id==='move'?Math.max(.72,settings.opacity):settings.opacity;e.style.setProperty('--normal-opacity',e.style.opacity);
      geometry.push({id,x:xp,y:yp,w:size,h:size,hidden:e.hidden});
    }
    syncUtilities();
    if(layoutWarning){const pairs=controlOverlaps(geometry);layoutWarning.textContent=pairs.length?'Possible control overlap: '+pairs.slice(0,4).map(p=>p.join(' / ')).join(', '):'No bounding-box overlaps in this layout.';}
  }
  function refreshFade(){if(!hud)return;hud.classList.remove('idle');clearTimeout(fadeTimer);fadeTimer=null;if(fadingEnabled()&&!edit&&visible)wake();}
  function curve(v,mode){return mode==='precision'?v*v:mode==='fast'?Math.sqrt(v):v;}
  // Register early at window capture so GeForce NOW's own gesture handlers
  // cannot interpret a stick drag as a simultaneous native camera gesture.
  // Only events originating on a stick are intercepted; never intercept game taps.
  const stickRoutes=new Map();
  const captureTypes=['touchstart','touchmove','touchend','touchcancel'];
  function stickRoute(ev){
    for(const el of ev.composedPath()) if(stickRoutes.has(el)) return stickRoutes.get(el);
    return null;
  }
  for(const type of captureTypes) window.addEventListener(type,ev=>{
    if(!settings.isolateSticks)return;
    const route=stickRoute(ev);if(!route||(!canControl()&&!edit))return;
    // Avoid swallowing any unrelated touch in an unusual mixed-target event.
    if(Array.from(ev.changedTouches||[]).some(t=>t.target!==route.element&&!route.element.contains(t.target)))return;
    route.touch(ev);ev.stopImmediatePropagation();
  },{capture:true,passive:false});
  const buttonRoutes=new Map(), ownedButtonPointers=new Map(), ownedButtonTouches=new Set();
  function buttonRoute(ev){for(const el of ev.composedPath())if(!el.hidden&&buttonRoutes.has(el))return buttonRoutes.get(el);return null;}
  for(const type of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture'])window.addEventListener(type,ev=>{if(type==='pointerdown'){ownedButtonPointers.delete(ev.pointerId);const route=buttonRoute(ev);if(route&&(canControl()||edit))ownedButtonPointers.set(ev.pointerId,route);}const route=ownedButtonPointers.get(ev.pointerId);if(!route)return;try{if(type==='pointerdown')route.down(ev);else if(type==='pointermove')route.move?.(ev);else route.end?.(ev);}finally{if(type==='pointerup'||type==='pointercancel'||type==='lostpointercapture'){ownedButtonPointers.delete(ev.pointerId);}blockEvent(ev,'isolatedControlEvents');}},{capture:true,passive:false});
  for(const type of captureTypes)window.addEventListener(type,ev=>{const ts=Array.from(ev.changedTouches||[]);if(type==='touchstart'){for(const t of ts)ownedButtonTouches.delete(t.identifier);const route=buttonRoute(ev);if(route&&(canControl()||edit)){for(const t of ts)ownedButtonTouches.add(t.identifier);if(ts.length===1&&ev.isTrusted)route.touchDown?.();}}const own=ts.filter(t=>ownedButtonTouches.has(t.identifier));if(!own.length)return;if(type==='touchend'||type==='touchcancel'){buttonRoute(ev)?.touchEnd?.();for(const t of own){ownedButtonTouches.delete(t.identifier);}}if(own.length!==ts.length)return;blockEvent(ev,'isolatedControlEvents');},{capture:true,passive:false});
  for(const type of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture']) window.addEventListener(type,ev=>{
    if(ev.pointerType!=='touch')return;
    if(settings.isolateSticks&&(canControl()||edit)&&stickRoute(ev))ev.stopImmediatePropagation();
  },{capture:true,passive:false});
  // Observe native touches without delaying taps. Claim only drags over the visible stream.
  // Native start/end are intentionally delivered to the site to avoid stuck native touches.
  let screenTouches=new Map(), screenPointers=new Map(), screenGesture=null, pointerGesture=null, screenTimer=null, screenDeadline=0, suppressClick=null;
  function clearScreenGesture(){if(screenGesture||pointerGesture)stopScreen('reset');clearTimeout(screenTimer);screenTimer=null;screenTouches.clear();screenPointers.clear();screenGesture=null;pointerGesture=null; suppressClick=null;axes[2]=axes[3]=0;change();}
  function screenActive(){return !rightMode&&!nativeSurfaceMode()&&enabled&&visible&&!edit&&settings.cameraMode==='screen'&&panel&&panel.hidden&&!document.hidden;}
  function streamBounds(){let best=null,area=0;for(const el of document.querySelectorAll('video,canvas')){const r=el.getBoundingClientRect();const w=Math.min(innerWidth,r.right)-Math.max(0,r.left),h=Math.min(innerHeight,r.bottom)-Math.max(0,r.top);if(w<innerWidth*.45||h<innerHeight*.35||w*h<=area)continue;const s=getComputedStyle(el);if(s.display==='none'||s.visibility==='hidden')continue;area=w*h;best=r;}return best;}
  const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
  const wowNum=(k,f,lo,hi)=>clamp(Number.isFinite(Number(settings[k]))?Number(settings[k]):f,lo,hi);
  const swipeThreshold=()=>wowNum('wowSwipeThreshold',10,4,24);
  const interactIndex=()=>[1,2,3,4,5,10,11,12,13,14,15].includes(Number(settings.wowInteractBinding))?Number(settings.wowInteractBinding):2;
  // Faster intentional drags claim earlier; gentle movement retains the configured threshold.
  function claimThreshold(distance,elapsed){const base=swipeThreshold();return settings.wowPrecision?Math.max(wowNum('wowMouseSlop',8,4,16),base*(distance/Math.max(8,elapsed)>.18?.65:1)):base;}
  // Smooth horizontal response from small adjustments to a fast flick.
  function turnFactor(speed){
    const t=clamp((speed-.06)/.36,0,1);
    return .56+1.02*t*t*(3-2*t);
  }
  function precisionVector(dx,dy,dt){const mag=Math.hypot(dx,dy);if(!mag)return [0,0];const speed=mag/Math.max(8,Math.min(80,dt));const gain=wowNum('swipeGain',3.5,.4,4);const input=speed*gain*(settings.adaptiveCamera?(.75+.65*Math.min(1,speed/1.2)):1);const strength=Math.min(1,Math.tanh(input*1.15));let x=dx/mag*strength,y=dy/mag*strength;
    if(settings.adaptiveCamera&&settings.cameraMode==='screen'){x*=turnFactor(Math.abs(dx)/clamp(dt,8,80));y*=turnFactor(Math.abs(dy)/clamp(dt,8,80));}
    if(settings.wowHorizontalAssist&&Math.abs(dx)>2.5*Math.abs(dy))y*=.45+.55*Math.min(1,Math.abs(dy/dx)*2.5);return [x*(settings.invertX?-1:1),y*(settings.invertY?-1:1)];}
  function wowCamera(x,y){return isWoW()?[clamp(x,-1,1),clamp(y*wowNum('verticalRatio',.8,.25,1.5),-1,1)]:[x,y];}
  let hitBounds=null,hitAt=-Infinity;function hitStream(){const now=performance.now();if(now-hitAt>80){hitBounds=streamBounds();hitAt=now;}return hitBounds;}
  window.addEventListener('resize',()=>{hitAt=-Infinity;});window.visualViewport?.addEventListener('resize',()=>{hitAt=-Infinity;});
  function wowRightEligible(){return rightMode&&isWoW()&&enabled&&visible&&!edit&&!!panel?.hidden&&!document.hidden;}
  let rightMarker,markerTimer;
  function markRightTouch(x,y){
    if(!rightMarker||!settings.rightClickMarker)return;
    clearTimeout(markerTimer);rightMarker.style.left=x+'px';rightMarker.style.top=y+'px';rightMarker.hidden=false;
    markerTimer=setTimeout(()=>{rightMarker.hidden=true;},650);
  }
  const wowRightBridge=createWowRightBridge(()=>performance.now(),wowRightEligible,()=>{},setTimeout,clearTimeout,()=>[wowNum('rightOffsetX',0,-8,8),wowNum('rightOffsetY',0,-8,8)]);
  rtcProbe.setMouseObserver(wowRightBridge.observe);
  // Capture only a real, single-finger game-surface gesture. Native events are
  // never prevented here. Movement does not cancel explicit right-click mode.
  window.addEventListener('touchstart',ev=>{
    wowRightBridge.cancel(ev.isTrusted&&ev.touches.length===1);
    if(!ev.isTrusted||!wowRightEligible()||ev.touches.length!==1||ev.changedTouches.length!==1)return;
    const t=ev.changedTouches[0],path=ev.composedPath();
    if(path.includes(root)||path.some(el=>el instanceof Element&&el.matches('button,a,input,textarea,select,[contenteditable=true],[role=button],[role=dialog]')))return;
    const b=hitStream();
    if(b&&t.clientX>=b.left&&t.clientX<=b.right&&t.clientY>=b.top&&t.clientY<=b.bottom){
      inventoryTap(t,b);
    }
  },{capture:true,passive:true});
  for(const type of ['touchend','touchcancel'])window.addEventListener(type,ev=>{
    if(type==='touchcancel'||ev.touches.length){wowRightBridge.cancel();return;}
    for(const t of ev.changedTouches||[])wowRightBridge.end(t.identifier,t.clientX,t.clientY,ev.isTrusted===true);
  },{capture:true,passive:true});
  function gamePoint(ev,x,y){if(!screenActive())return false;const path=ev.composedPath();if(path.includes(root)||path.some(el=>el instanceof Element&&(el.matches('button,a,input,textarea,select,[contenteditable=true],[role=button],[role=dialog]'))))return false;const r=hitStream();return !!r&&x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom;}
  // WoW uses the original native game-surface touch lifecycle.
  function screenAxis(x,y){
    const gain=wowNum('screenTurnGain',1.65,1,2.5);
    cameraAxis(x*gain,y*gain,true);
  }
  function cameraAxis(x,y,screen=false){x=Number.isFinite(x)?clamp(x,-1,1):0;y=Number.isFinite(y)?clamp(y,-1,1):0;if(!screen)[x,y]=wowCamera(x,y);if(axes[2]===x&&axes[3]===y)return;axes[2]=x;axes[3]=y;change();}
  function stopScreen(reason='end'){clearTimeout(screenTimer);screenTimer=null;cameraAxis(0,0);}
  function armScreenStop(delay){
    screenDeadline=performance.now()+delay;
    if(screenTimer!==null)return;
    const tick=()=>{screenTimer=null;const remaining=screenDeadline-performance.now();if(remaining>1){screenTimer=setTimeout(tick,remaining);return;}stopScreen('idle');};
    screenTimer=setTimeout(tick,delay);
  }
  function screenMove(g,x,y){if(!Number.isFinite(x)||!Number.isFinite(y))return false;const now=performance.now(),dx=x-g.x,dy=y-g.y,mag=Math.hypot(dx,dy);
    if(settings.wowPrecision){
      const first=!g.claimed, elapsed=now-g.startedAt, d=Math.hypot(x-g.startX,y-g.startY);
      if(first&&(d<claimThreshold(d,elapsed)))return false;
      if(!first&&mag<wowNum('swipeJitter',.7,.2,3))return true;
      if(first){g.claimed=true;}
      const [ax,ay]=precisionVector(first?x-g.startX:dx,first?y-g.startY:dy,first?elapsed:now-g.at);
      screenAxis(ax,ay);g.x=x;g.y=y;g.at=now;g.lastMotionAt=now;wake();armScreenStop(wowNum('swipeStop',35,25,100));return true;
    }
if(!g.claimed){if(Math.hypot(x-g.startX,y-g.startY)<swipeThreshold())return false;g.claimed=true;g.x=x;g.y=y;g.at=now; // use initial direction, not a jump from the joystick center
      const d=Math.hypot(x-g.startX,y-g.startY);const v=Math.min(.85,d/24*settings.swipeGain);screenAxis((x-g.startX)/d*v*(settings.invertX?-1:1),(y-g.startY)/d*v*(settings.invertY?-1:1));
    }else if(mag>=Math.max(.7,Number(settings.swipeJitter)||.7)){const dt=Math.max(8,Math.min(80,now-g.at)),speed=mag/dt;const strength=Math.min(1,speed*settings.swipeGain*(settings.adaptiveCamera?(.75+.65*Math.min(1,speed/1.2)):1));screenAxis(dx/mag*strength*(settings.invertX?-1:1),dy/mag*strength*(settings.invertY?-1:1));g.x=x;g.y=y;g.at=now;}else return true;
    wake();g.lastMotionAt=now;armScreenStop(wowNum('swipeStop',35,25,100));return true;}
  // The first camera touch may claim motion, while additional native touches
  // still reach the streamed interface. Never suppress native mouse down/up.
  const nativeWowTouches=new Map(),nativeWowPointers=new Map();let recentNativeWow=[];
  function clearWowGuard(){recentNativeWow=[];}
  function noteNativeWow(x,y){const now=performance.now();recentNativeWow=recentNativeWow.filter(t=>now-t.at<600).slice(-12);recentNativeWow.push({x,y,at:now});}
  function nativeWowClick(ev){const now=performance.now();return [...nativeWowTouches.values(),...nativeWowPointers.values(),...recentNativeWow.filter(t=>now-t.at<600)].some(t=>Math.hypot(ev.clientX-t.x,ev.clientY-t.y)<26);}
  window.addEventListener('blur',()=>{nativeWowTouches.clear();nativeWowPointers.clear();recentNativeWow=[];});
  function nativeWowTouch(t){nativeWowTouches.set(t.identifier,{x:t.clientX,y:t.clientY});noteNativeWow(t.clientX,t.clientY);}
  function blockEvent(ev){if(ev.cancelable)ev.preventDefault();ev.stopImmediatePropagation();}
  function newScreenGesture(id,x,y){const now=performance.now();return {id,startX:x,startY:y,x,y,at:now,startedAt:now,claimed:false};}
  function reconcileScreenTouches(ev){
    if(!ev.touches)return;
    const surviving=new Set(Array.from(ev.touches,t=>t.identifier));
    const fresh=new Set(ev.type==='touchstart'?Array.from(ev.changedTouches||[],t=>t.identifier):[]);
    const stale=id=>!surviving.has(id)||fresh.has(id);
    for(const id of screenTouches.keys())if(stale(id))screenTouches.delete(id);
    for(const id of nativeWowTouches.keys())if(stale(id))nativeWowTouches.delete(id);
    if(screenGesture&&stale(screenGesture.id)){stopScreen('lost touch');screenGesture=null;}
  }
  window.addEventListener('touchstart',ev=>{
    reconcileScreenTouches(ev);
    if(pointerGesture){if(pointerGesture.claimed)stopScreen('touch takes over');pointerGesture=null;}
    if(!ev.composedPath().includes(root))clearWowGuard();
    if(nativeSurfaceMode()||!screenActive())return;
    const ts=Array.from(ev.changedTouches||[]);
    for(const t of ts){
      if(screenGesture||!gamePoint(ev,t.clientX,t.clientY)){if(!ev.composedPath().includes(root))nativeWowTouch(t);continue;}
      screenTouches.set(t.identifier,true);
      if(screenTouches.size===1&&!screenGesture){screenGesture=newScreenGesture(t.identifier,t.clientX,t.clientY);}
      else{stopScreen('multitouch');screenGesture=null;}
    }
    if(ts.length)suppressClick=null;
  },{capture:true,passive:false});
  window.addEventListener('touchmove',ev=>{
    if(nativeSurfaceMode())return;
    reconcileScreenTouches(ev);
    const ts=Array.from(ev.changedTouches||[]);
    for(const t of ts)if(nativeWowTouches.has(t.identifier))nativeWowTouches.set(t.identifier,{x:t.clientX,y:t.clientY});
    let claimed=false;
    if(screenActive()&&screenGesture&&screenTouches.size===1){const g=screenGesture,t=ts.find(t=>t.identifier===g.id);if(t)claimed=screenMove(g,t.clientX,t.clientY);}
    if(claimed&&ts.length===1){if(ev.cancelable)ev.preventDefault();if(settings.isolateSticks)ev.stopImmediatePropagation();}
  },{capture:true,passive:false});
  for(const type of ['touchend','touchcancel'])window.addEventListener(type,ev=>{
    if(nativeSurfaceMode())return;
    for(const t of Array.from(ev.changedTouches||[])){
      if(nativeWowTouches.delete(t.identifier))noteNativeWow(t.clientX,t.clientY);
      screenTouches.delete(t.identifier);if(screenGesture?.id!==t.identifier)continue;
      if(screenGesture.claimed&&type==='touchend')suppressClick={x:t.clientX,y:t.clientY,until:performance.now()+350};
      stopScreen(type==='touchcancel'?'cancel':'end');screenGesture=null;
    }
  },{capture:true,passive:false});
  // Pointer-only fallback for browsers that occasionally omit touch events.
  // A touch event takes ownership before motion so the same swipe is never sent twice.
  window.addEventListener('pointerdown',ev=>{
    if(ev.pointerType!=='touch')return;
    if(ev.isPrimary===true){
      const g=screenGesture;
      const paired=!!g&&performance.now()-g.startedAt<100&&Math.hypot(ev.clientX-g.startX,ev.clientY-g.startY)<3;
      if(g&&!paired){stopScreen('new primary');screenGesture=null;screenTouches.clear();nativeWowTouches.clear();}
      screenPointers.clear();nativeWowPointers.clear();
      if(pointerGesture){stopScreen('new primary');pointerGesture=null;}
    }
    screenPointers.delete(ev.pointerId);nativeWowPointers.delete(ev.pointerId);suppressClick=null;
    if(nativeSurfaceMode())return;
    const g=screenGesture,now=performance.now();
    const paired=!!g&&now-g.startedAt<100&&Math.hypot(ev.clientX-g.startX,ev.clientY-g.startY)<3;
    if(!ev.composedPath().includes(root)){
      clearWowGuard();
      if((g&&!paired)||!gamePoint(ev,ev.clientX,ev.clientY)){
        nativeWowPointers.set(ev.pointerId,{x:ev.clientX,y:ev.clientY});noteNativeWow(ev.clientX,ev.clientY);return;
      }
    }
    if(gamePoint(ev,ev.clientX,ev.clientY)){
      screenPointers.set(ev.pointerId,[ev.clientX,ev.clientY,now]);
      if(!g&&screenPointers.size===1)pointerGesture=newScreenGesture(ev.pointerId,ev.clientX,ev.clientY);
      else if(pointerGesture){stopScreen('multitouch');pointerGesture=null;}
    }
  },{capture:true,passive:false});
  window.addEventListener('pointermove',ev=>{
    if(nativeSurfaceMode())return;
    if(nativeWowPointers.has(ev.pointerId)){nativeWowPointers.set(ev.pointerId,{x:ev.clientX,y:ev.clientY});return;}
    const p=screenPointers.get(ev.pointerId);
    if(!p||!screenActive()||screenPointers.size!==1||screenTouches.size>1)return;
    if(!screenGesture&&pointerGesture?.id===ev.pointerId){
      if(screenMove(pointerGesture,ev.clientX,ev.clientY)){
        if(ev.cancelable)ev.preventDefault();
        if(settings.isolateSticks)ev.stopImmediatePropagation();
      }
    }else if(settings.isolateSticks){
      const distance=Math.hypot(ev.clientX-p[0],ev.clientY-p[1]);
      if(distance>=claimThreshold(distance,performance.now()-p[2]))blockEvent(ev);
    }
  },{capture:true,passive:false});
  for(const type of ['pointerup','pointercancel'])window.addEventListener(type,ev=>{
    if(nativeWowPointers.delete(ev.pointerId))noteNativeWow(ev.clientX,ev.clientY);
    screenPointers.delete(ev.pointerId);
    if(pointerGesture?.id!==ev.pointerId)return;
    if(pointerGesture.claimed&&type==='pointerup')suppressClick={x:ev.clientX,y:ev.clientY,until:performance.now()+350};
    stopScreen(type);pointerGesture=null;
  },{capture:true,passive:false});
  window.addEventListener('click',ev=>{
    if(ev.composedPath().includes(root)||nativeSurfaceMode()||ev.button===2||nativeWowClick(ev))return;
    if(screenActive()&&suppressClick&&performance.now()<suppressClick.until&&Math.hypot(ev.clientX-suppressClick.x,ev.clientY-suppressClick.y)<24){suppressClick=null;blockEvent(ev);}
  },{capture:true,passive:false});
  function bindStick(e,id,knob){
    let current=null, originX=0, originY=0, radius=1, visualRadius=1, lastX=0,lastY=0,lastAt=0, swipeTimer=null;
    const index=id==='move'?0:2, camera=index===2;
    let runTimer=null,runReady=false;let steered=false;
    function clearRunHint(){
      clearTimeout(runTimer);runTimer=null;runReady=false;
      e.classList?.remove('run-ready');
    }
    function trackRun(dx,dy){
      if(id!=='move'||!settings.autoRunButton||edit||openPanel||rightMode)return;
      if(-dy*radius<sprintBoundary+6||Math.abs(dx)>-dy*.48){clearRunHint();return;}
      if(runTimer!==null||runReady)return;
      runTimer=setTimeout(()=>{
        runTimer=null;
        if(current===null||!canControl()||edit||profile!=='wow')return;
        runReady=true;e.classList?.add('run-ready');
      },320);
    }
    let sprintBoundary=1;
    function setAxis(x,y){
      if(camera)[x,y]=wowCamera(x,y);
      if(axes[index]===x&&axes[index+1]===y)return;
      axes[index]=x;axes[index+1]=y;change();

    }
    function move(x,y,eventAt,source,coalesced=0,used=false){
      if(!Number.isFinite(x)||!Number.isFinite(y))return;
      if(edit){const r=hud.getBoundingClientRect();if(r.width&&r.height){settings.positions[id]=[Math.max(3,Math.min(97,(isWoW()&&settings.leftHanded?1-(x-r.left)/r.width:(x-r.left)/r.width)*100)),Math.max(6,Math.min(94,(y-r.top)/r.height*100))];layout();}return;}
      if(camera&&settings.cameraMode==='swipe'){
        const now=performance.now(),dx=x-lastX,dy=y-lastY,dt=Math.max(8,Math.min(80,now-lastAt));
        const mag=Math.hypot(dx,dy);if(mag<settings.swipeJitter)return; // accumulate small movements, ignore stationary noise
        lastX=x;lastY=y;lastAt=now;
        const speed=mag/dt, gain=settings.adaptiveCamera?(.65+.85*Math.min(1,speed/1.2)):1;
        const strength=curve(Math.min(1,speed*settings.swipeGain*gain),settings.curve);
        const [ax,ay]=settings.wowPrecision?precisionVector(dx,dy,dt):[dx/mag*strength*(settings.invertX?-1:1),dy/mag*strength*(settings.invertY?-1:1)];
        setAxis(ax,ay);if(!settings.lightweight)knob.style.transform=`translate3d(${ax*visualRadius}px,${ay*visualRadius}px,0)`;
        clearTimeout(swipeTimer);swipeTimer=setTimeout(()=>{setAxis(0,0);knob.style.transform='';swipeTimer=null;},settings.swipeStop);return;
      }
      const dx=(x-originX)/radius,dy=(y-originY)/radius;
      trackRun(dx,dy);

      const mag=Math.hypot(dx,dy), unitX=mag?dx/mag:0,unitY=mag?dy/mag:0;
      const dead=Math.max(.01,Math.min(.3,Number(settings.deadzone)||.06));
      const normalized=Math.max(0,(Math.min(1,mag)-dead)/(1-dead));
      const gain=camera?settings.sensitivity:1;
      const strength=Math.min(1,curve(normalized,camera?settings.curve:settings.moveCurve)*gain);
      let ax=unitX*strength*(camera&&settings.invertX?-1:1);
      const ay=unitY*strength*(camera&&settings.invertY?-1:1);
      if(isWoW()&&id==='move'&&autoRunning&&settings.wowSteerRun){if(mag*radius>5)steered=true;if(dy>.3){stopAuto();setAxis(ax,ay);}else{ax=clamp(ax,-.85,.85);setAxis(ax,-Math.sqrt(Math.max(0,1-ax*ax)));}}else setAxis(ax,ay);
      const visual=Math.min(1,mag)*visualRadius;
      if(!settings.lightweight)knob.style.transform=`translate3d(${unitX*visual}px,${unitY*visual}px,0)`;
    }
    function start(k,x,y){
      if(current!==null||(!canControl()&&!edit))return false;wake();
      const r=e.getBoundingClientRect();if(!r.width||!r.height)return false;
      const floating=!edit&&(camera?settings.cameraOrigin==='floating'||settings.cameraMode==='swipe':settings.moveOrigin==='floating');
      steered=false;      if(!camera&&!edit&&!(isWoW()&&id==='move'&&settings.wowSteerRun&&autoRunning))stopAuto();
      originX=floating?x:r.left+r.width/2;originY=floating?y:r.top+r.height/2;
      radius=Math.max(1,Math.min(r.width,r.height)*(camera?.29:wowNum('moveTravel',.34,.22,.55)));visualRadius=r.width*.28;
      if(id==='move')e.classList?.add('moving');
      current=k;active.set(k,end);lastX=x;lastY=y;lastAt=performance.now();sprintBoundary=Math.min(r.width,r.height)/2;
      if(camera&&settings.cameraMode==='swipe'&&!edit){setAxis(0,0);}else move(x,y);return true;
    }
    function end(normal=false){if(current===null)return;
      const latch=runReady&&normal===true&&canControl()&&!edit&&!openPanel&&!rightMode&&settings.autoRunButton;
      clearRunHint();
      if(id==='move')e.classList?.remove('moving');
      active.delete(current);current=null;clearTimeout(swipeTimer);swipeTimer=null;
      if(latch){startAuto();}
      else if(isWoW()&&id==='move'&&autoRunning&&settings.wowSteerRun&&!edit&&normal&&steered)setAxis(0,-1);else{if(id==='move'&&autoRunning)stopAuto();setAxis(0,0);}knob.style.transition='';knob.style.transform='';if(edit)save();}
    end.isMove=!camera;
    const consume=ev=>{if(ev.cancelable)ev.preventDefault();ev.stopPropagation();};
    const matching=ev=>typeof current==='string'&&current.startsWith('touch:')?latestChangedTouch(ev,Number(current.slice(6))):null;
    function touch(ev){
      consume(ev);
      if(ev.type==='touchstart'){if(current!==null)return;const t=ev.changedTouches[0];if(t)start('touch:'+t.identifier,t.clientX,t.clientY);}
      else if(ev.type==='touchmove'){const t=matching(ev);if(t)move(t.clientX,t.clientY,ev.timeStamp,'touch');}
      else if(matching(ev)){end(ev.type==='touchend');}
    }
    stickRoutes.set(e,{element:e,touch});
    for(const type of captureTypes)e.addEventListener(type,touch,{passive:false});
    e.addEventListener('pointerdown',ev=>{if(ev.pointerType==='touch')return;consume(ev);if(start('pointer:'+ev.pointerId,ev.clientX,ev.clientY)){try{e.setPointerCapture(ev.pointerId);}catch(_){}}});
    e.addEventListener('pointermove',ev=>{if(current==='pointer:'+ev.pointerId){consume(ev);move(ev.clientX,ev.clientY);}});
    for(const type of ['pointerup','pointercancel','lostpointercapture'])e.addEventListener(type,ev=>{if(current==='pointer:'+ev.pointerId){consume(ev);end(type==='pointerup');}});
    e.addEventListener('contextmenu',ev=>ev.preventDefault());
  }
  function makeControl(spec){const [id,code,originalLabel,,,,icon]=spec;const label=originalLabel;const stick=code==='stick';const e=make('button','ctrl'+(stick?' stick':''),stick?'':label);e.type='button';e.setAttribute('aria-label',label); const knob=stick?make('span','knob'):null;if(knob){e.append(knob);setIcon(knob,'compass',label);}else setIcon(e,icon||id,label);
    nodes.set(id,e);hud.append(e);
    if(stick){bindStick(e,id,knob);return;}
    const route={down:null,move:null,end:null};
    const down=ev=>{
      if(inventoryBlocked(id))return;
      if(isWoW())wowRightBridge.cancel();
      if((!edit&&!canControl()))return;wake();ev.preventDefault();ev.stopPropagation();const p=ev.pointerId;if(active.has(p)||e.dataset.hold)return;
      e.dataset.hold=String(p);try{e.setPointerCapture(p);}catch(_){}let move,release;
      if(edit){
        move=v=>{const r=hud.getBoundingClientRect();if(r.width&&r.height){settings.positions[id]=[Math.max(3,Math.min(97,(settings.leftHanded?1-(v.clientX-r.left)/r.width:(v.clientX-r.left)/r.width)*100)),Math.max(6,Math.min(94,(v.clientY-r.top)/r.height*100))];layout();}};
        release=()=>save();
      }else {
        const binding=code==='interact'?interactIndex():code;
        const started=performance.now();
        cancelDigitalRelease(binding);btn(binding,1);e.classList.add('held');
        move=()=>{};
        release=v=>{
          if([0,1,2,3,8,9,12,13,14,15].includes(binding))releaseDigital(binding,started,v?.type==='pointerup');
          else btn(binding,0);
          e.classList.remove('held');
        };

      }
      const end=v=>{route.move=route.end=null;active.delete(p);delete e.dataset.hold;e.removeEventListener('pointermove',onmove);e.removeEventListener('pointerup',onend);e.removeEventListener('pointercancel',onend);e.removeEventListener('lostpointercapture',onend);release(v);};
      const onmove=v=>{if(v.pointerId===p){v.preventDefault();v.stopPropagation();move(v);}};
      const onend=v=>{if(v.pointerId===p){v.stopPropagation();active.delete(p);end(v);}};
      route.move=onmove;route.end=onend;active.set(p,end);e.addEventListener('pointermove',onmove);e.addEventListener('pointerup',onend);e.addEventListener('pointercancel',onend);e.addEventListener('lostpointercapture',onend);
    };route.down=down;buttonRoutes.set(e,route);e.addEventListener('pointerdown',down);
    e.addEventListener('contextmenu',ev=>ev.preventDefault());
    // Prevent the overlay button gestures from also reaching the game's
    // document-level touch handlers. No listeners are added to the game surface.
    for(const type of ['touchstart','touchmove','touchend','touchcancel']) e.addEventListener(type,ev=>ev.stopPropagation(),{passive:true});
  }

  function createEuiCopy(host,onOpen){
    const parts=["!EUI_TN1w3Pnoq4FrPhBJXaINcPHT5KMcBW9YUV0JWwa6eJKxB5LC5K)77mJSbJJtAzBzV2NI8NvgnZO5B(KfpCzEp2VlYYLALQZWlZ9zM7sfWFwuKKGpgZn8hUm3ThtdZltglYp)2OKIyrC4L5bmECSwLdZWZLDEsIiFTit8(lonYaMCepdFLRll)3k4zIlIG5c)BUbSICXOe593ZZINzUlrmgq7IONLWZZLrBbdyR1amU6ZwP3CAsYy0VMBnDp2vCjUo0yHIppHCmyjNxymA1hLXMvQapi2C9kXEJqUCLPeStj4uisKQLkFaSptvSMCwLloPE4ZxR3KRO)fxMotkugogJ5UoSvWZ3RbGeYGlZ0BETmtq5amhQ3OSRep7dYC5CzI0ChM8s2WVlN8m7W3iJJfQgH952Ocr93HEAs6kUY1gxrjYOBcxLPlwUAmTBzThMXgrHx(yYXxbBGxkUBUurzPUSBSpmg8(zY7f24fCvCIxXJY0HIBnHeuKUqz2nXGHKBgP1jyaU9fEL5iBAD2koupbttMfLiSzbDw82OY6fwOWvquOe55yz4kjMZCG904Z4PVvSWyJa7ZxJ7GiqFMUWmzX1C1sXz6eyJqT0AZyzoUcHG)zKPuzNpBjFTiLhd5zbu0ytvr61Z5geQwMUcgZG1Gd2sdE3EviW6v7fBlvgWKWCMGbh67JMego5QRV4NEti565yYz0tth1WPuApBQUgmfQi1ILPCEvFYfylXHDOHZXH(0qomS3WhjlyZZefJSWy0fNVSwa6XwOZeqOaPNrlhxUU6nt5lHm7PzqPnwk55XsRH8XvYebmLD5oBrbw8SVRoiyRRwoeD1bDjh0ZwJnzXICH5tQtcg2e8xu0m9zG759YC(U(TW5TGn58Uni97Z5D)bN)lY5D()fN)zO8UnO89yHtM(2Zh)d2(xdBFqlS9(Bz7DEz2ENGwy7wWMS9(7t29pAKDaaku)SEXNT1v)hJ0729F7K(WdI07)ds)FHs8DzFAQ9C9DzBikUNhwWfWwzj39g2cLRltHr2tyAHTZ0QAU4)qR)hVK1RZedFcLRYWDpwgo4yz4Ehld3)yz4bhbd3fnSRZrWYdyZmCvKOLVz97WHf3xu03PfrrlytrXUpvfS9wDhO4OhRi951PArw6ze6AQOvtaVZW27x35fLNEbTOwuUEUg5F7DSFwPG)mnYBroVnHBALdytfMVIQWdSL6tkcPU2nlcTGnlcB5UwA)7Q)htryCgFjAoBYppvKKmxRVHGEeNWvsyV4OKLFMdU0OfeTrpIV8VBx4ArAd1CQp0w18bd)o0a8rKqnO(Dl(AUHJ3cP1TaRpvNlPAIgxEyxwQwQmWsE25Vl88RX9UmrYuc8jxDd7w1jE(2d3CNAGZE3jXHBQboLwYZ1zVp45fnvqPLSgPJFPn8DAE8jRnQDU0AgP(PvbRmOkMoX1gv7lxDa(ZjE9c2ZJQ1V5Gmt3QaZ1XJ6y6Y(5crHa8ltr(xYA9X4REUgTszi6v1iSwX5bKR6SZqEqesfF9RFj4xjvY18uQsBDTX74Gaop12YPV9ZstlRp)wIlxNGHwNzhd5wtgFKHA41JoT)4PZgtF3f(WzAqSPKKKOJOUQxPJrbtPkh75H8TQ3SLdHIuqB01e1T6TZI4jq88kFQfVd0lqhDtfyNY((e4w70Hz0P0oBe5ivZMIi)sWTZUhoB87ejYoKmez8idMsHa0EDu(Ls)hIS8JwVLwlk231p8R)NROunF)VdUsLM8M6VYP0dTvaK4Nf4u0LgsXNf49LRu1jbaRw0eYNn3aDZIUbe)ku025aBIUXwzpMoLhbnybkLtLshmTQV)6ep)D3nW2kh7pKdA7uR4PvdzbQdhNprLivIqkOwMj4MpWlsmujEQodKLZdTN2bT5VQ1RlfGHz45qGNI)ssNPxNYZmRbP9qlJQddbK8KlwJgYQMa6lcIqwMAF8pa", "!EUI_TFv32Pnoq4xL(c0ESnGnyUIqHTztst2G7F7n9iSvaDIqYRKCachE33zgzmgAtVOB3ZzVyVcPXsAM5BM5Bg2DLnj9jUXk0kvNHxz7M62wYHFEOskXTfmhB3v2WKunCoJOGBNSjxwvWlYUYgNYkk0klEIbPtKsUDf3W)WLVfU2fmd(HbPk(ghS5YcviPI54hGVeLkoisXwXTHDthl1vfVktxLV8vF(o4vdt1gbx5yoWeTHPFeKfKk5QfUL3ObRjonVY60RqJXlw1T7quTULI8hvCRvf1nyiDpR4zHAbDVUPSkNgp3dALBwodUCyh8C9GBYxX3HRSUTsuhRGRyuK94xowl1g0TtnQG3e2dF)0f4YyA5CCzcTKbl7fnC)EYeEsyfZfsHBlIEY1ST2RS9tTSN4f3PTKwl1cLdImz3E31tMMHF3WL3DU0W0nQorKo2QEDysWW9Kfs4TuN)ynIdIEqiLTffNoh3DEyGc(9s3uA4LOHWKIfk4WJN8(Sj3t2j35aieTZUeuaxFtj5zoqTt1Mvmh6csMqTV2NxcPnxOnaULrII60ox5EUvxzY515ljPLgXkMzlTMRyZLuUwV01Ici6gghtoWsUyXsNYJ3NO9(qkbSytzjAX4hMjEgJUuArLc98tH62EydshNEXTzz3EJhOF9GU1iDyab0dGAdZJzyQYucqzMlwCpeRd6pSz)VH7hCC)fyAXXTJGTW7Uh90CMfRsEbVoQB0jEnMALaPw5l1MpRcAT7lqQquV)jUAWbhDqVFOJsz9TC0W4ZC0Kt90KApDbxXnm5U2EGhEB5drrbd)26)G03D79x(N3((SrxV3JhmPBzBqBQpNZUgstZeqk2zi6psND7m8ft08qQDPE9Ssep(LKlLK8lhHr3Vx76Rlyu5AF4ylQ558ilUxQ9fhEgYUnYkz5a(r9eaWeKceEvRuwi7V5GVvyHY8T10PlGMdKQHVmIq0XAdeONEqxJa(wuxtpCQXmxMWj5hRodJ9QQsb1YQwLTrr4hEhWJmzvPBlCt(cmXWMD4XMbbMFVs94yaVZ2tMylm4p0xVZtewAZAieI8UcidV91AaCUz202Y(K2ilUzMxlfvMpXmQJ3pXF)A5F52hEaOhvHDrcGqGfsVAoZnsYnUj15Mxz7aPM8CTcI4BNbP12rZNB4pjap6A2CU0sTvbcmR(Kmx0SaMAL1bPR8BvYTEdvdR(0sUcWMcUAkfU8k(Wz6Kwz5JLmRLAAH2aKtVb0Y0Ptcgmcvcsswz4iczG4(xvitQK6aszmbVP)qFdHYLm1G62KgMqsp3I8IVtjiYOnwyYL8t)i1ciUD4zSwll0Rv3WuSfufla35fRa(qO4sq1(0Oe51h8NKrloWZav5OoW)CpsKVxEsTbApJFbIsu)oP45NzguYXjE6K(iFBB3Oz2NbPJpklbVqg2l(KJ2oxOFQasIO0WoXelMQA1961wQ4oj12QaUFndxMg1MwXPKcqfF84Si9GPgGb8OsqKJ7G1Gj7zuLdkndK6eLtBeCfF7CHcnOOGgtfVttydYLb6B6LJ8evhRfa)KMkaP66hn8OaKRRFNwcqYU(DBjGy7QjNib(kYHigp)i3jUPH4e30WAIBWhPxFIxNqZLSsAGskNDFt8QjFPjALK(HdsogRADSxksf9)rQ)vJuqNGkGeUjo1l9c)(JrPMJ8cXOOG)leJAJ3X9odVJtodVJhCgE3V3VcapP(pT0f(BqisvBE2SVXGjg9(Tz0hvzyi2FpFfCaEnlzHFIHDeWyo8PjF34q8WJTF8rHn1nyFD0aFqA7HoUj08urTrvl9CKa8FgC6)eiYpaePS6qBp)l4B8oY5y5lNsJMbn5kOSO2887OXUGxVYL5)txRxc(DMghAyhH96sU6RRX5hWt4nfSr9okFrd)htJ9gH1ck331wmAv9(65xm8)QIBH(4JLW)K133eUkm9PtWKxUQuBiTd1bsCgzW8EqBWeV9)na", "!EUI_nFvuZPnoq4Fr9gSnyaNNceCsMKMKdCAM5EtyRG1ffjojrj0o5)(T7kBzdTDME5P7jqFsA3vR(2Vv(73yhN9vUXk0kvYz3yhM5oSLd)88oPehwXCSVFJnACMgwNruXTlERuURIxvCJnnJvvPvwyfXrzlKsU9vUH)41lzIQCd7voov0GSNX))KOYvRgfd(jkYdDfxSP2PIg7Xk5s5QTSsHAJIwwC2gJE32wSHi2ip2s9(w4e)Uj4ln69UA70SLxF5vfxC)t3rbWoLW1m1WSg0K2DiQwj(gNS(KmR24(SUctclV)2fiKcIuAfrr(aylZ4oK3DMIssXjs7nrZjlMc5X(jwvR3)unxTsl15DRhHlyMnCNfrN4rFaIddt4w5oiXGrPvCy2H(zFuj1LV8GgZVq8OfkhCvwC)d3UiVaJzdx(WPOrzVPsO8A2b1NIhn6S3VbYu7(O2kAs6rg7Dk50JgmVM5(osJk9)zCgxXwljUdCP8vHvSwifUditsUNDWs354QHWr4aA5h)8b)7Dk3Bbw7AM5lDEBuMId0zmGwV5C52AMAWFeht3)pRvo)LDdBtuj55Sk(IqOpHIqCri7oBVkziT2mGjehrEnjSTl4s2HgEqAaDLZWvBaQtYGZOLZReUz63APntolKjYpnGAw6j4rzo26oSipMENtkuCIqpUDend(N2ciCXjqQyjKgIg1m4sCqAZGz4GXEUmmLHvj4kxtkjNobDWximqo6llwwC98ZVLI5UjNdKFdL3mTEdkDB9vu2AVNENQeGJ0mw5lyDQQ63CN4FX7Zbd7mcMxOTFEPt8vEWittdgzANrMoQXi(7sSmvXLZ0MkU54GysCy)tsc7FsRN7TV7XuT7GAqdpqP4M)twmCSsBmo)nhxvnBZmETqvvWwJQhXd)j5Sto0jJdUyyuWfd7CrKVYj(Om3VFeo9mVqaJCley(ZzEpWhvaaYa9H8jGK)ikBAw5oRt)kSQb)0v97hvP0LcyMExkf1IYxuCRTtFnjZPz2pU8t6Ow9hmlIsIXj9LeVWW2OvlfvqD3PkIXz1Gu11Q56xxZCTAKB0M2EaGkMfvST1yZpUFxd9d5LAv1titWl6r9AeyMAZQDqZLC8KS33UAYaV6GfTrBp4yV6I9Ldgk6AWNqkaByBvnnUbnjWCRq2v(pC8(ZDCRRWa8poD3eN9phJeoW5)6waqHZpM(NGjAQP(r5)(W4fWNIhe6aenaVYtZQBFLbYg6l57pZWvUWbYYbTZeVoNE9FZjk3XZmTHtECdZpC4HzuYE(NseN2Cp4b)m7TR6h9ypbAc8XmpUnV3sxvA0sjsrgLvRP2Ba3OMZWAVJpBPz7S8zsX3(gZurKlVHa05sM1kkdGtAS(FbLhhBL))1WakU9hx8fv0bH2R)S5N5rl)8YsWQ5itWJTSv9Vf4YtbM12ui1tvc7Oz8LNmoS(OP9sF99D4whNyzq)Qp6LbPS(OZcQArunEHE7TEDuOAY5hamtGdSMl17PenQw235JiKGx9ddUZpm4NP0WMkgpdeUDj5tIlqyG00M5Ad0tBjCPTZcOK03rFuWDWZI3kzo6JcG7kh9M3Ra2Tez4Klc3vsx9mMPL7N6RtvTwG8CIhSeKRleV2eoTL0iApdmUP2bqVl8A(epiMgNdtCnOG6fDx3D8I8uyFS(JnS76FMefiMJtBEdyRLPWZRW7G22RKA3T8NDyQgEhQKQi7pH3Zibcst0sUq88ZIYDs3bY7f(Na0l5MBGALklPW(CV)31EbK2lzso1Go02GQsWdUTWlLeQAW0ec2xVCkr8gq7SPd6VqTonB(I7kwS8iXWoqukCqJo4GM2KX9poF(Gd6nt5Tt7s6d87BfNBcCe7IDQnCTcJ8IWn7cf)1datOiuYCoKkFJBZdhLl4m47cpkfn5S2(SfybDN5OqQXCtiKhK7Sf1goNMY)DDb89Ap67Ecb(TBcM86x3cFDxb1CQuIIC4TM2GFuY7)la", "!EUI_TJ12Yjooq0FL9hy2Y3WyepfsGzsLjHSbpvQ9rHTaufHeLKyjzsX)(26In2oKzcz2lvT78e4wsTAD6(OUB98vQ(O)GivubNhp8kvcs)0gc8ZITmM5ZsSg)8vQW(ibmpjTKOg)ybBBjPm)kvkcxwk4kygrHOXmgrTMijF5YVWP6js8AIzObOncfvtDtShAHOyR7FBeuUg0Y5JVjF8DxPYqsc7wVWrtZZNEnS3Oh5FiQx)HM)(epSFWW9MTwJLlj6ttpdsQ0sSvlHrE18JPS0uJYIrBovv04Cff1ZDU2WWprKNOEoYbZcZNJv65y57hTtITQlWC2(rvwuqIvzX(Z47tFnG9iV6CEV3L6Q12al8NGMlundoZq5tV9Ul)4NYBPKMITwvsyGxrFW6jngwp0wf5CgwPOfZ0pXitaHPgHJy0V(vSSSwAIhsoBRepclnwqgIwi4ZOFLaXgdTRSeg1WJYjpQTdeAT(yKsJlE4Gu707J2GNpUKQVwusMriokBgsTsSZm18wQ82kkAtmB(2fluWinWJ(Md(NhpPnCeBK6qIK0kCWACWoqu0L8Cxuuj5i68TIXrHj1yCqVUkpbbX7AX6rWgyHWNn3Ur445m)jVdEgAfOULiVtSJBe1hTg)i8HIho0Sa4RCHgZ8dUbUTJYxAVPeolsXUzBWfgjE3Wsq0fujPWIK9qvgFF7oDVeV5WOjOlME)nNKd5uJaISQ(mgZajQjMBITqWkmChFkQGklye7rzUqwsKULApQobNXd(1S(ovvTZZmwRfURKCUGjK3btDG113zGp(AdmYmGXloWz8vk2FwQp)GFYryRqZq3e6STnL(XJkTEdRoEMfNf1qGzDzXneywswItrRWQl82)elOPes91e9krP5RXpUH6g1DgGbp4Str3iKRXqk1ieT0IXjiUj)im17XqIvH8x2iffkBAeXjME8aXWgz3Kw0hTGY0qk(NTjxuBimM6ziazaK0c(jllWFjkWbMYzpnZnJ97DCQsYc8wM(chV9BqPIFjLkTfLkUnLkm99WPsqU7E(3IsLurP8as(pjvhJuL0HufN1HufFCsf4nOMquRQVgVKwyk(ejRPHOLvAlen3PN9Dx35BLkYBBDznx3fufb)wxz)MRe4Kkb)DyQJyqE53W6Cv055IJ(omXKVhtmQdt87LDlm(V10B13KDmUyVFME7F80B5V)0BdqZzGbXOkOtiFwM8R85zYDffxbttbVgr)7qHI264hG4G)fQC7YsEvH9(a86wjDLNNFOnPCFBxtQBSCYHEdDOPvQtWKx0X3K2TCbh0fM96EAPELTVo7kwrWm9QprOlxP5rzw6JUDiAiKTEhrwnNdXN3ciLetT7DCvjQlTESAIFqwnXpyqnXpCOlf88L2EiSlbWIUr0bUEdC2iaFtnSwn0qJ1475SRgYTHeWnFUf0v198M4ekJ12iJ6F42PWU3Q1ZBr3A2Sze86j29GrwOnS2BamDIjerBCtuPsBhUvBGTW8bThZdRUaLx20Eh3wqWXCBHDCBHV0TfFAUnNN3IiHPhCB9Fv)wOhLARM0dQjTFTAsh4Zq5xY3kei8vcbCC7xpe41Dp7B(qnDG34JbVwHnH3KxcV(6Q(pjygHkAfg7aP4kPTcGREOOFg2(xbsh8nq6gVs4)FUA)O3f3f1CN)JJA1pcwxI)rXSOJJrnHXxpaT9Uhm0h6OuZm110SCYsOm29(Gry4QMeTgCuqZhF(32slEOuI31(r0smAVhsvGzvLbILfGI4840GHnQN2wcbK(rS18YwND35MVL4s6wLj203z8okhSPzpq5FwiEW0On4d)dISQTcJQUVEoU6tjBPNvuq4ARPv96G29Zf(COxGO64gBjBU4MS6Eb2YzIIh(S1iT9cG5fReU28b32oJh7ASUy1ZoqBLfIpibUdAfMBcyfB5LM(9DcXsnfZUC9gWpLBzqfmkX(WF(Z3()e"];
    // Keep the four literal recovery strings discoverable by the custom layout editor.
    const fullProfile='!EUI_'+'TVX2wnUrYFL8dm5yjljBl)e2GzMDGbcOjKKxYPTCJTwKL0QldWWH)9TU0TulzbdMe2n7M5jRUuRQRQ66E3(HpwmY)lY8IO0KKHt)yHJF59zs4NRRIJXHReLIh(yH1i)uyE5rRKfhDxyC1k5QGpw45lwTknPaMHTL)rXXYITYC5N)WbHLakNjYXxzz5x8VQe5YpecZf(mlp)Qc5S4OV(vr(QllVpwUaG6IqNhlkkIcRb65VnfaJR(LBsV9G44fiDTKr9i)tfr46qpltelJjcdwYLvLLPjxfTQCtINnWBw2kyVxgTEtPc4qfWZbojkzDIdaCSFs1wIytSWjnchFr6Tfj0Ny5NMhjtkfipwynWFdm(RPaGycHRZtV9WOCjjdqzy6Tj8kjY)5OIOLrXrL3JcV4Bf3xqug)47JwTsM0HTpI5keQtd0dIZ2isSy(kmok8MGn5PvR3SG2Ty8HsSze7vSGi8nWg4hL3VmkHKsU(3Wdwau)LrFvY8lqQ4epveMNgiVRmGafMwLu2mrVPezgMMgJmy9lSvYiwSE5gbOpbtlkpmwYsH08v1CftfmOGnaxKilkq1WnrOmBaSNUAUi7e51LmhWJVa3braJ9tRkp76lejRLZtJHnIK1moxfvGRqaqFLrzKANJ)AXwzMyfiNLGsdlQct3UuuIGmK0AWOe0aSxTzWNAPHaRNXlQvvM4hbZ5mK5qAF2zbbND6fF443hqKEbkCMTR4WaojshXIAdWeRIMw(5jd(XXej4VgFCi94s8rh6rb84OPpsyGLZKjgHHfijUCTbdA7FDAUeyfq8mB9c16ME75I1GK9GCq1gvLST9ZmGC1MOyjmLgzhRuGkpTj1jE1KQ6rKuN4seOnRJD21xxil)LK35nTlWFnHMPJpqE2pVnVRtp28mWU28wDm6BBZB9DB(VPn)G)EzZ)eM8wDm5h5hC25NC0IVBT)sS2N0J1(4AR9HpV1(qVES2zGDT2h32y35nZyhaakQ)E61)oRx9)zg9wU)VUrFWEz078DJ()dgI31)xoNZR31)wYe32gv4883Wg3JM2JjNRFcYz7yPf0VLM25IZd9(fph2nTed2XKtJy33ke79wH4rVviE8BfIN8gGyxeXwdEdW8e)llfjHYEQz9pHKfBhu0zqpbfzGDdk6UBuW(D1TNbhT9RYE64u9ew6jc01nIMra8Ht73F9WNn80ZelQNixpLJ8)4ESFYqbVgh59eoVVa30kp2)0iyEVa9W90P6thuTJ5XJO38zI1)3MeoxwYKWF8LDS)QCXACn5TJImzC8Y00Biq0QDHmRtCnYISoU2KP)j4k4ru1AIzx2ouukW(XXcba7NNwerMODAJMRFwAusjSKZp6tbhDbYu5Y4ZjG70ed)7sENTdhM)(KjdAvD((JQjduyY2AqRu)Fwu5PWeJKHokC4mOBIemomYqZajM5TbyzIMNENfZvTDCVh0Z7Sh51IIao)NQKvsaFLvfFlKngPltzK1aBnPzZMYTuQ2dECydIGk4FKuAgB2g3tJsI2kYinKTgp3yPcWfzSxLXCHvzk9Q)i8L1aVPmX0OzFxzUywjf3yeLV6IZVCbv5aoyEk4UuPChNgsbNonDf6YpkPadDG2j63uR7JUzHWdBjto9BVmued8Zp6qf4ma8yKgEJg4qx2(KawJNH(LPz0oBiri6ztCKJcy9ShHZgR0HmsbHHmxewIIuGb5gQ4OcETpbwEKPwATiEVX91lVH7Q4rTRKthNHOgZxnqrHSgaLdbd4aKKMs8hd4ZQvshldWAvxqo(llbVqH3a5quLqBNtybDNTYr(PzIqWXyI1Gb6egGPPRG4D2onv3wR5WhfbI7moheosZ1y6mRkoljokrgqm16CPO8NfvXLKkEwAoKDtrahVgX5VLMUvLhdmd7beWdWZczE62mrE5widPaLxyddkTx4hqolbcrdd(WksYPotd8Ou8J0GsGYyr5Y840Qv)qqAv4MF4xoF3SW8)zIUbDU1LBucRWQcsZ2tboXXHkvTuNXJkYdAbf9vijq67C8fvLP48UgZxG1JhIZZf(s5wjzxxGAlfyGhyRnHOh(X2QQClcivvRMsbTgvNdKR90hz12V0xWoiTlXxKRadNxVRnRrANUK8gvtusCa01rXXMGa)b4OUBd0HI56FxwUmdjerC06KwU1a1UsqeI0PdjkGp)UmIZkHLDrA(wrjYcXqG2hv8mQ0W2ubei7HM6kxilsRYPaoCm6SCWbC(9D8aRtJWYZZmncwE3A1hdQeWd3LLHum(c2SDiPwuLO8OTNr3MOd3IMIuCYvICiblqvzbjqXKtVa2RhmEA94JXXtAgpdvlAgIEpMqo0G04efL7MHytYt2T46rKpiionuvYVKmWye4vWI6GWRMv15MyX9Y4jzul32mQLxhgDuBoDKItxltGabXpyYbS41GhS19AVtvyV)Sl(WVD2Nco4Khz5HiUCJPqJZj01uddY9gfbJbszTYsxf2bghNYQhSpcNAyOJxOGXHS6fafm5R2IhewZepmQau0Vx5qznuwgxXLa4xKpMNMdS6c9ADa4XbxRf6znxugevglB0pXcIWLQvNjXxyJjZUMAQ32SY7HVuUgfnfbAKHPE)pQsUzoSLsUWDmLb)u6jpWTrSk)kro1plDvs0CvW)vo2sILdfwBSQ8IdIL5Ln5)pe8LkHQpbnJ7X07koy5si0zeqvNiwkJlOdnhmdlsBPrZjUaH3OumHqr3ZXdtHNUAJmPjz)bQfwpNDdJcr9K3bRYIfhnyYb4IGM6v5suAJTn93tq)bXKFCAxNdvJU1Wwnpr5SpxeftOBD4Q2ksmza2LZP8a6OLHoY8mfXZvfGEQirSwMZI7WvBN1UiKj1vQ(kTl9gW2rvLuCKxhsS5isJueyr3ktTzV2QuPcmJBpe7MHjBuhbFI)8gyJWpiaJO0AQM6cJP(jtQH0zy0UZmq6VggHJv(gcsXvlnr(S1X6PZwUU5TCxQqOQoOVOgGQDllOmCmB4Rr(ZHsm9vDrLZm6pHovWl05SQbCSoZvnGz6gJyM94OP9LFjWzn(yXb1oyXb1ExXbisChx3D(2Da6X69RA9L6DRr(FwdPzVYyAp1oL933PEt3PaV5vGt469jx)z84MDP6P8e7r2d(RWEKP82ZTJ82Buh5T3KU1v5(NHaFKk1BhizEusPiVIGDi4DtCy(grjLPBi)qlpKprU8ynAWSpF32dSNj0dp9i1GpSwWNyNzeYKu0Sb)iDHKgZLZqYk1b5fTck4vyEyGJjkeNevbZTjdD4KBHSRTTOvDy9NDOeYWrvOUxn0llZ5ITgQAZUCvu5S07unF3E80AjXIUeKAQDGB5dBpD6pUfEyOy5QugwJ0JO3GpOtsBpulSqr2X5IvywLgnmDOb4dJYbz0pF0fbFy(bNW5xv)YxyLFCBDawQPo)9SMXbonibLl0NJx4WVi)2NbjJel1HLMjsKXZ23ESm287ot1iIbk9GKeDFs2ZJdOULxGxezYkOub5g8SoelPtJ1PhzwhME4O6LWXQEjCAwclB1zWAk5E5u4e1bwiOLfimMpxya8ZjaaudKj5oaP1Rt3jG4v9nRxov5rBkaAm2umpuNAN4LPqgRVA3pEU1nuWEApvR)tvYIYGCydIZW12)F1gsRC9FY(D0t3tnBu6Z1)uBZ(No9XwvfRczx7tuF7pkXQSAxqfEvFx(pL0Es73mrTP1UW5xn5HnlLWhFyL2EQBvfd8uH2Njt9Ott6fhNNE7NZwym1ldZtJJXSWD93KYrMDWkGrLZ282ECXJhRW(Vb6pTXYF98OInGKyxSw329u1v9MpxipietbKY)GHDH29OgWXDbmt710JvvQ)c14J7mUE(wtmeFMRD9Uo(I6eoBbToRZwqRt9So)QStyhnyxU4bGMjMcOmgsEH6OFu7f3LGuVQ8W6LJhwVotOHklg1bPV24CA1T7yn3nJlGnTQIKbuwvTVn8FojQCroMYkvMBMrrVGCtKVwwUFfR20ZTHklDSDlY8xDR7y0asmgpZbpLlfVE05zRqhZCVk0vJTjQR87syZ9v43XXAqZPC5ovLmBV)td6Z3GJsKCqvUUZ9M1tyZEvwbVf3sB6EK6aiGCRdVPbQn7xitS8iizpmu4Ls5kvYNKwD9X2RrPrfCnYmQkNxsBXhIqzjHtZjA6qwSqC4O1ClXgad6bNVyF7wo1Y4bUDrUJYkgRwBMQxjMvmSJ80IauCoyubLvXfKUvCxDjBJXrbPLIy1lZu3IfvtjHie6mGvBdTVukU(AIFeTsxLlYmVpNhE2vFAV2q2xnaBc1hehtfWUO)cF)MhV2igv6vg99hOBzjbHccu7YU7lo(PErTt8jmXRrSIxQ5)DobFlEcDwwtOh3l06f8v0ic8Mbjkour)QdeonV8uz5M0v4OJUllIFlZdWlB2S98)KQzO7CQBd9VsKNhLM)dz5PHfy09S99idAmmST7ywmcp8PsjyoqoWPBksXdGcYepVPWpJhR9jd2ay3EVKNXJQQ2xjVgpGYdz72NXKA4UMuETmPg22KYY71yt54Rsw()sMuoAtkLaj47gv9zu50XOA44ogvd73OYdVM1GcixcNyDuytfAo1jMsyJtmDOJQgBJVBEvEH8L9DJn)UdJkKIx6xoY8lbBYcQyQ9LuNfdXLFbFhxpTYwC23Ws05BzjA3Xs8BfDJlQ5nl8wTNS(SfD)E4T)JhEl41hEBI)YyGGIJkGAnurzc(OkoJ6MTOft1xJgUHrM3ufDI96EzORQHtppOPuKakEPKR666uidWfnv7WstckdyHQTu4ZkiTlRby0RX16kJ76aEwC0XCB2CvZl2G6pOsw6TYC9CA0pphKu5IOsUMCvkQRBx09GX1g(01vqv090h1L(vxRTUVol7uGO(O4bXNUvHSgIltxgW5kHhR(GUOw3TJfrXXTjs7M((n0QRxn99C(CCXUuk2Y92iwEDjA1(jqMwF5uUokVOKBWPzzGTK5tA)oDpAS5YqRlM9Vp7x9kGTPJhVRSBOgAlPwDLTDKzd7vMz3VmQ795PFzw7vFaRUHR(LOZQU)L2EuDfeHxRZ8Ji42n3a1GavIsYnG9aLkW7HLigxgQ)j1nIIfSV38kknKs3MWaFmQnsQGOT6Gd2nqnqGkebcfjJDyFujf)Zae0xWgi6itR72UEdRiRAfQrEkFFAmtKhFNaiHFCAjEPoX(ij)ImMuMmFrJsU9aEkhgD91rHqMd3tREWoc3lern(yBRF4Q0eiqTeiw(HqLc69mLfeDThBLbVld7IM0juvkqGX2SwUb89tr)4ugacOkjQu9kDIeC(h4xeTIVXqK(ifLIVaqxC2jhr)LnQ3Ju)btWBk59l2rN3Z4fADChDNtGxGrSXBfZLGqBrZ8Pa50oAXc1X0aq1MauhDAopah(TFUNRc2(E3PDvxhSQxlUSg71czOAqR7Hn18jixQlKBJWJjHtYCfFlREGKa56xDuVN7T30MR7dNP1DQl007SNWhk(96B4KUF7gNIDXcZegx02FJrpB0AsU6o2Jx0PdGq6HBwqYiyNy1oPjt9bDjG9QYa2PZTBa(oif3rzf)0mzYVFBAEm9NOIjfufG)xBKwcZV40OIcyXz)6rhSvnw1dQCjDGmNLmh)dGSqxg9TGudSaUjk5K00BWQY576SUgeKaVQEoCYSYQiULYuZa1TsCXhRpwRxW5iYfoWQmNiUhyDJ79h1taGjO744PIYWnpWYf(aDAGaPyTrKGbcPlm9dpQacQ2rI4pSfV5Y8FYLWy8ifA4Vh)3a';
    const xpProfile='!EUI_'+'Dj1YoUnmmWFL9hOfXjojDPVTPEbcCFe06w0Rk2kjcRmLHiDQDd8)Ejv2cuSN0OHCehsQBv0w4QnsUaIRkQOCGN6TYXPbVxV2AyZTkkBleK8IUwlvo24hATT1v0gW02gqsZ4rO07TuNnA)X(pkYEYe1apcODKLl7BXSujoQbKilb3)OqtNLYYHD(Wq7d1HHMlp8RdYRMbHOZISHflszWpfUfG3IN5lFoiUzd0mqCOtnZDAmpVqllFX18cAjcxMVOiPJC)XHNt6YbZah08ofq(7ngrC2knV1IsBN9MIiEYR1OtKeXKFUd3f8HO22qex8(S167dNv4Me8Oc3MGgbUEzX8CYcxDK7OZ74jD65)TzIQOpaK5QT9qGsvTp4qw2m1F9WNkFUwJhT(dVLndgXvlt1ycFx22ffZjhMM3(qZlVoXfQtoV))P2ah1BVDnKw(RHX(OTxnIX7oJsY7k)sD53s(0YSmcvFMNgfI8X(uNXszFoe7mS2cEJdNFTNViFBEkeL5w98DUvqVjYoJFFxFiY1ZQLA86Mw6WtHOv(Tn)xa';
    const key='cloudtouch.eui.thumb34.lastCopy';
    const dock=make('section','eui-copy'),note=make('div'),row=make('div','fg-row');
    dock.hidden=true;dock.setAttribute('aria-label','Right-thumb v34 codes');
    note.setAttribute('role','status');
    let last=0,busy=false;
    try{const n=Number(localStorage.getItem(key));if(Number.isInteger(n)&&n>=1&&n<=4)last=n;}catch{}
    const actions=make('div','fg-row'),manual=make('textarea');
    manual.hidden=true;manual.readOnly=true;manual.setAttribute('aria-label','Manual EUI copy');
    async function copyProfile(code,n=0){
      if(busy||dock.hidden||profile!=='wow')return;
      busy=true;manual.hidden=true;note.textContent='Copying…';
      try{
        await navigator.clipboard.writeText(code);
        if(n){
          last=n;
          try{localStorage.setItem(key,String(n));}catch{}
          highlight();
        }
        note.textContent=code===xpProfile?'XP bar only · Paste into EUI Profiles → Import. Updates Data Bars only.':n?'Copied '+n+'/4 · Paste and activate in EUI':'Compact v34 · Paste once in EUI. Check for 5,760 characters before Continue.';
      }catch{
        note.textContent='Select all and copy the code below.';
        manual.value=code;manual.hidden=false;manual.focus?.();manual.select?.();
      }finally{busy=false;}
    }
    const start=action('Copy EUI compact · v34',()=>{
      if(profile!=='wow'||edit||busy)return;
      reset('eui-copy');panel.hidden=true;onOpen();dock.hidden=false;row.hidden=true;
      copyProfile(fullProfile);
    });
    start.setAttribute('aria-label','Copy EUI profile');
    const xpOnly=action('Copy XP bar update',()=>{
      if(edit||busy)return;
      reset('eui-copy');panel.hidden=true;onOpen();dock.hidden=false;row.hidden=true;
      copyProfile(xpProfile);
    });
    xpOnly.setAttribute('aria-label','Copy XP bar update');
    xpOnly.title='Updates the Data Bars module only. Other EUI modules are preserved.';
    const recovery=action('Split codes',()=>{
      row.hidden=!row.hidden;manual.hidden=true;
      note.textContent=row.hidden?'Tap Compact to copy one profile.':'Recovery · Copy and import each part in order.';
    });
    recovery.setAttribute('aria-label','Split codes');
    const full=action('Compact',()=>{row.hidden=true;copyProfile(fullProfile);});
    full.setAttribute('aria-label','Copy full profile again');
    const buttons=parts.map((code,i)=>{
      const n=i+1;
      const button=action(String(n),()=>copyProfile(code,n));
      button.setAttribute('aria-label','Copy EUI part '+n);
      row.append(button);return button;
    });
    const close=action('×',()=>{dock.hidden=true;});
    close.setAttribute('aria-label','Close EUI codes');
    actions.append(full,recovery,close);dock.append(note,actions,row,manual);host.append(dock);
    for(const type of ['pointerdown','pointermove','pointerup','pointercancel','touchstart','touchmove','touchend','touchcancel','click'])dock.addEventListener(type,e=>e.stopPropagation());
    function highlight(){
      buttons.forEach((b,i)=>b.classList.toggle('suggested',i===last));
    }
    highlight();
    row.hidden=true;
    function render(){
      start.hidden=profile!=='wow';start.disabled=edit;xpOnly.hidden=start.hidden;xpOnly.disabled=edit;
      if(start.hidden||edit||!panel.hidden)dock.hidden=true;
    }
    return {start,xpOnly,render};
  }

  function setToolbarExpanded(bar,button,expanded){
    bar.classList.toggle('toolbar-collapsed',!expanded);
    button.setAttribute('aria-expanded',String(expanded));
    setIcon(button,expanded?'up':'down',expanded?'Hide Cloud Touch toolbar':'Show Cloud Touch toolbar');
  }
  // Only resume a live MediaStream that was playing when Safari went away.
  function liveGame(v){
    return !!(v?.isConnected && !v.ended && v.srcObject?.active &&
      v.srcObject.getVideoTracks?.().some(t=>t.readyState==='live'));
  }
  const pipMode='picture-in-picture';
  const floating=(v,doc)=>doc.pictureInPictureElement===v||v.webkitPresentationMode===pipMode;
  const gameSize=v=>v.clientWidth>=innerWidth*.45&&v.clientHeight>=innerHeight*.35;
  const byArea=(a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight;
  function playingGame(doc=document){
    const videos=Array.from(doc.querySelectorAll('video')).filter(v=>v.isConnected&&!v.ended&&!v.paused&&
      (floating(v,doc)||liveGame(v)&&(gameSize(v)||v.videoWidth>=480)||
       !v.srcObject&&v.currentSrc&&v.readyState>=2&&gameSize(v)));
    return videos.sort((a,b)=>Number(floating(b,doc))-Number(floating(a,doc))||
      Number(liveGame(b))-Number(liveGame(a))||byArea(a,b))[0];
  }

  function confirmWindow(v,doc,open){
    return new Promise((resolve,reject)=>{
      let timer,finished=false;
      function finish(ok,error){
        if(finished)return;
        finished=true;clearTimeout(timer);
        v.removeEventListener?.('webkitpresentationmodechanged',check);
        v.removeEventListener?.('enterpictureinpicture',entered);
        if(error)reject(error);else resolve(ok);
      }
      function entered(){finish(true);}
      function check(){if(floating(v,doc))entered();}
      v.addEventListener?.('webkitpresentationmodechanged',check);
      v.addEventListener?.('enterpictureinpicture',entered);
      timer=setTimeout(()=>finish(floating(v,doc)),1800);
      try{
        const pending=open();
        pending?.then?.(win=>win?entered():check(),err=>finish(false,err));
        check();
      }catch(err){finish(false,err);}
    });
  }
  function gameSurface(){
    const direct=playingGame();
    if(direct)return {video:direct};
    // Search open player components only on a PiP tap, never on a timer.
    const roots=[document],canvases=[];
    for(const scope of roots){
      if(scope!==document){
        const video=playingGame(scope);
        if(video)return {video};
      }
      for(const canvas of scope.querySelectorAll('canvas'))if(gameSize(canvas))canvases.push(canvas);
      for(const el of scope.querySelectorAll('*'))if(el!==root&&el.shadowRoot)roots.push(el.shadowRoot);
    }
    return {canvas:canvases.sort(byArea)[0]};
  }
  // The video element preference is separate from browser permission.
  // Only change the selected video for this explicit corner button request.
  async function floatGame(v,doc,standardFirst=false,result={}){
    if(!v)return false;
    if(floating(v,doc))return true;
    if(doc.pictureInPictureEnabled===false){result.reason='SecurityError';return false;}
    const disabled=v.disablePictureInPicture===true;
    const attr='disablepictureinpicture',original=v.getAttribute?.(attr);
    let opened=false,restored=false;
    function onMode(){if(v.webkitPresentationMode!==pipMode)restore();}
    function restore(){
      if(restored||!disabled)return;
      restored=true;
      v.removeEventListener?.('leavepictureinpicture',restore);
      v.removeEventListener?.('webkitpresentationmodechanged',onMode);
      v.removeEventListener?.('emptied',restore);
      try{
        if(original!=null)v.setAttribute(attr,original);
        else v.disablePictureInPicture=true;
      }catch(_){}
    }
    try{
      if(disabled){
        v.disablePictureInPicture=false;
        if(v.disablePictureInPicture){result.reason='Locked';return false;}
      }
      opened=await requestWindow(v,doc,standardFirst,result);
      if(opened&&disabled){
        v.addEventListener?.('leavepictureinpicture',restore);
        v.addEventListener?.('webkitpresentationmodechanged',onMode);
        v.addEventListener?.('emptied',restore);
      }
      return opened;
    }catch(_){result.reason='Locked';return false;}
    finally{if(!opened)restore();}
  }
  async function requestWindow(v,doc,standardFirst,result){
    const methods=[];
    try{
      if(v.webkitSetPresentationMode&&v.webkitSupportsPresentationMode?.(pipMode)!==false)
        methods.push(()=>v.webkitSetPresentationMode(pipMode));
    }catch(_){}
    if(doc.pictureInPictureEnabled!==false&&v.requestPictureInPicture)
      methods.push(()=>v.requestPictureInPicture());
    if(standardFirst)methods.reverse();
    for(const open of methods){
      try{if(await confirmWindow(v,doc,open))return true;}
      catch(err){result.reason=err?.name;if(result.reason==='SecurityError')break;}
    }
    return false;
  }
  // Only mirror a canvas on explicit request. The temporary video lives in the
  // overlay shadow root, outside all stream detection and input routing.
  function canvasPlayer(canvas,host,ready,failed){
    const v=document.createElement('video');
    v.muted=true;v.playsInline=true;v.style.cssText='position:fixed;left:0;top:0;width:2px;height:2px;opacity:.01;pointer-events:none';
    let stream,closed=false,timer;
    function close(){
      if(closed)return;
      closed=true;clearTimeout(timer);
      stream?.getTracks().forEach(t=>t.stop());
      v.srcObject=null;v.remove();
    }
    function fail(){if(!closed){close();failed();}}
    function expire(){if(!floating(v,document))close();}
    timer=setTimeout(fail,4500);
    v.addEventListener('leavepictureinpicture',close);
    v.addEventListener('webkitpresentationmodechanged',()=>{if(v.webkitPresentationMode==='inline')close();});
    v.addEventListener('error',fail);
    try{
      stream=canvas.captureStream(24);
      stream.getVideoTracks()[0].addEventListener('ended',fail);
      v.srcObject=stream;host.append(v);
      v.play().then(()=>{
        if(closed)return;
        clearTimeout(timer);timer=setTimeout(expire,14000);
        ready();
      },fail);
    }catch(_){fail();}
    return {video:v,close,get active(){return !closed;}};
  }

  function canReplay(last){
    return !!last&&liveGame(last.video)&&last.video.srcObject===last.stream&&last.video.paused;
  }
  function createThumbZones(host,shadow,sync,onGuideEnd){
    let guideTimer=null;
    const tools=make('div','zone-tools'),label=make('span');
    let draft=null,drag=null,chosen=0,scale=1;
    function adjust(n){
      const z=zones[chosen],v=draft[chosen]||{};
      const displayed=parseFloat(z.el.style.width)/scale;
      draft[chosen]={...v,size:clamp(Math.round(displayed||z.w)+n,38,116)};render();
    }
    function finish(commit){
      if(commit){settings.zoneLayout=draft;save();}
      draft=null;drag=null;edit=false;tools.hidden=true;
      root.classList.remove('zones-open');panel.hidden=false;sync();
    }
    tools.hidden=true;
    tools.append(label,action('−',()=>adjust(-4)),action('+',()=>adjust(4)),
      action('Reset slot',()=>{delete draft[chosen];render();}),
      action('Cancel',()=>finish(false)),action('Save',()=>finish(true)));
    shadow.append(tools);
    cancelZoneDrag=()=>{if(drag){draft[drag.i]=drag.old;drag=null;render();}};
    function begin(){
      reset();draft={...settings.zoneLayout};edit=true;visible=true;hud.hidden=false;
      root.classList.add('zones-open');tools.hidden=false;panel.hidden=true;sync();
    }
    const zones=[],keys='1234567890-=ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const binding=thumbBinding;
    function zone(i,x,y,w,h){
      const el=make('div','thumb-zone');
      el.setAttribute('aria-label','Direct slot '+(i+1));
      el.addEventListener('pointerdown',e=>{
        e.preventDefault();e.stopPropagation();
        if(draft&&!drag&&e.button===0){
          chosen=i;const old=draft[i]||{};
          drag={i,id:e.pointerId,x:e.clientX,y:e.clientY,old};
          el.setPointerCapture?.(e.pointerId);render();return;
        }
        if(el.hidden||openPanel||rightMode||!canControl()||edit||e.button!==0)return;
        keyPress(binding(i))(true);
      });
      el.addEventListener('pointermove',e=>{
        if(!drag||drag.i!==i||drag.id!==e.pointerId)return;
        e.preventDefault();e.stopPropagation();
        const v=drag.old,r=host.getBoundingClientRect(),margin=22;
        const px=innerWidth/2+680*scale/wowNum('thumbScale',.96,.8,1.2),py=innerHeight/2+320*scale/wowNum('thumbScale',.96,.8,1.2);
        const baseX=x+wowNum('thumbX',0,-100,100),baseY=y+wowNum('thumbY',0,-100,100);
        const cx=px+(baseX+(v.dx||0))*scale+e.clientX-drag.x;
        const cy=py-(baseY+(v.dy||0))*scale+e.clientY-drag.y;
        const dx=(clamp(cx,r.left+margin,r.left+r.width-margin)-px)/scale-baseX;
        const dy=(py-clamp(cy,r.top+margin,r.top+r.height-margin))/scale-baseY;
        if(zones.some(o=>o.i!==i&&Math.hypot(x+dx-o.x-(draft[o.i]?.dx||0),y+dy-o.y-(draft[o.i]?.dy||0))<38))return;
        draft[i]={...v,dx,dy};render();
      });
      el.addEventListener('pointerup',e=>{if(drag?.id===e.pointerId)drag=null;});
      for(const type of ['pointercancel','lostpointercapture'])el.addEventListener(type,e=>{if(drag?.id===e.pointerId)cancelZoneDrag();});
      for(const t of ['touchstart','touchmove','touchend','click','contextmenu'])el.addEventListener(t,e=>{if(e.cancelable)e.preventDefault();e.stopPropagation();},{passive:false});
      host.append(el);zones.push({el,i,x,y,w,h});
    }
    // Measured icon pitch 65.5px vs 76px guide pitch at the default scale.
    const fit=.862;
    for(let i=0;i<12;i++)zone(i,4+fit*(-246+(2.5-i%6)*76),fit*(94+(Math.floor(i/6)-.5)*76),76,76);
    zone(12,-104,182,68,68);zone(13,-36,182,68,68);
    function render(){
      if(draft&&!edit){draft=null;drag=null;tools.hidden=true;root.classList.remove('zones-open');}
      const active=!openPanel&&!rightMode&&!edit&&enabled&&visible&&panel?.hidden&&!nativeSurfaceMode();
      const rect=host.getBoundingClientRect(),s=Math.min(innerWidth/1360,innerHeight/640);
      scale=s*wowNum('thumbScale',.96,.8,1.2);
      const layout=draft||settings.zoneLayout||{};
      const points=zones.map(({el,i,x,y,w})=>{
        const v=layout[i]||{};
        el.hidden=!draft&&(!active||!settings.thumbDirect||settings.thumbOff?.[i]===true);
        return {el,i,x:x+(v.dx||0),y:y+(v.dy||0),size:v.size||w};
      });
      const preview=!draft&&settings.thumbGuide&&points.some(p=>!p.el.hidden);
      if(!preview&&guideTimer!==null){clearTimeout(guideTimer);guideTimer=null;}
      if(preview&&guideTimer===null){
        guideTimer=setTimeout(()=>{
          guideTimer=null;
          if(draft||!settings.thumbGuide)return;
          settings.thumbGuide=false;onGuideEnd();save();render();
        },10000);
      }
      for(const {el,i,x,y,size} of points){
        if(el.hidden)continue;
        const cx=innerWidth/2+680*s-(rect.left||0)+(x+wowNum('thumbX',0,-100,100))*scale;
        const cy=innerHeight/2-(rect.top||0)+320*s-(y+wowNum('thumbY',0,-100,100))*scale;
        // Keep the outer tap area. Split shared space halfway between neighbors.
        const cap=size,r=size/2;
        let poly=[[-r,-r],[r,-r],[r,r],[-r,r]];
        for(const o of points){
          if(o.i===i||o.el.hidden)continue;
          const dx=o.x-x,dy=y-o.y,d2=dx*dx+dy*dy;
          if(d2>=size*size||d2===0)continue;
          const out=[];
          for(let j=0;j<poly.length;j++){
            const [u,v]=poly[j],[a,b]=poly[(j+1)%poly.length];
            const m=u*dx+v*dy-d2/2,n=a*dx+b*dy-d2/2;
            if(m<=0)out.push([u,v]);
            if((m<=0)!==(n<=0))out.push([u+(a-u)*m/(m-n),v+(b-v)*m/(m-n)]);
          }
          poly=out;
        }
        el.style.clipPath='polygon('+poly.map(([u,v])=>((r+u)*scale)+'px '+((r+v)*scale)+'px').join(',')+')';
        el.style.setProperty?.('--guide',Math.min(cap,i<12?52:44)*scale+'px');
        const diameter=cap*scale+'px';
        Object.assign(el.style,{left:cx+'px',top:cy+'px',width:diameter,height:diameter,borderRadius:'50%'});
        el.classList.toggle('guide',!!draft||!!settings.thumbGuide);
        el.classList.toggle('chosen',!!draft&&chosen===i);
        el.textContent=draft||settings.thumbGuide?binding(i):'';
        if(draft&&chosen===i)label.textContent=binding(i)+' · '+Math.round(cap)+(cap<size?' max':'');
      }
    }
    function editor(container){
      const slot=make('select'),key=make('select');
      for(let i=0;i<14;i++){
        const o=make('option','',i<12?'Main '+(i+1):'Items '+(i-11));o.value=String(i);slot.append(o);
      }
      for(const k of ['Off',...keys]){const o=make('option','',k);o.value=k;key.append(o);}
      slot.setAttribute('aria-label','Direct slot');key.setAttribute('aria-label','Direct key');
      const map=make('div','slots'),buttons=new Map();
      const refresh=()=>{
        const i=Number(slot.value);key.value=settings.thumbOff?.[i]?'Off':binding(i);
        for(const [n,b] of buttons){b.textContent=binding(n);b.setAttribute('aria-pressed',String(!settings.thumbOff?.[n]));}
      };
      for(const i of [12,13,11,10,9,8,7,6,5,4,3,2,1,0]){
        const b=action('',()=>{
          slot.value=String(i);settings.thumbOff={...settings.thumbOff,[i]:!settings.thumbOff?.[i]};
          refresh();save();render();
        });
        if(i===12)b.style.gridColumn='4';if(i===13)b.style.gridColumn='5';
        b.setAttribute('aria-label','Toggle '+(i<12?'slot '+(i+1):'item '+(i-11)));
        buttons.set(i,b);map.append(b);
      }
      slot.value='0';refresh();slot.addEventListener('change',refresh);
      key.addEventListener('change',()=>{
        const i=Number(slot.value);
        settings.thumbOff={...settings.thumbOff,[i]:key.value==='Off'};
        if(key.value!=='Off')settings.thumbKeys={...settings.thumbKeys,[i]:key.value};
        refresh();save();render();
      });
      const advanced=make('details');advanced.append(make('summary','','Key bindings'),slot,key);
      const customize=action('Move and resize touch zones',begin);
      customize.setAttribute('aria-label','Edit touch zones');
      container.append(map,customize,advanced);
    }
    return {render,editor};
  }
  function mount(){
    if(root||!document.body)return;
    root=make('div');root.id='wow-touch-host';root.style.cssText='position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
    const sh=root.attachShadow({mode:'open'});const css=make('style');css.textContent=`
      *{box-sizing:border-box;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;font-family:system-ui,sans-serif}button{-webkit-tap-highlight-color:transparent;touch-action:none;cursor:pointer}button svg{width:62%;height:62%;pointer-events:none;filter:drop-shadow(0 1px 1px #000)}
      :host(.wow-simple) .hud>.utility[aria-pressed=true]{outline:1.5px solid #e5edf3;outline-offset:2px;box-shadow:0 0 7px #dae7f495}
      .use-result{position:absolute;left:50%;top:calc(49px + env(safe-area-inset-top));transform:translateX(-50%);white-space:nowrap;font:600 10px system-ui;color:#f4f5f5;background:#20292de8;padding:4px 6px;border-radius:8px;pointer-events:none;z-index:10}
      .use-result[hidden],.rune[hidden]{display:none!important}
      .rune:disabled{opacity:.35!important;pointer-events:none}
      .right-click-marker{position:fixed;transform:translate(-50%,-50%);width:25px;height:25px;border:1.5px solid #fff;border-radius:50%;box-shadow:0 0 0 1px #111;z-index:35;pointer-events:none}
      .right-click-marker::after{content:"";position:absolute;left:50%;top:50%;width:4px;height:4px;background:white;border-radius:50%;transform:translate(-50%,-50%)}
      .right-click-marker[hidden]{display:none!important}
      /* Reserve a 44px hit area outside the stream, otherwise below the minimap. */
      .pip-toggle{position:absolute;right:env(safe-area-inset-right,0px);top:env(safe-area-inset-top,0px);width:44px;height:44px;pointer-events:auto;display:grid;place-items:center;background:none;border:0;padding:0;color:#edf0f2;opacity:.78}
      @media (orientation:landscape){
        .pip-toggle{--gap:calc(50vw - 106.25vh - env(safe-area-inset-right,0px));top:max(env(safe-area-inset-top,0px),clamp(0px,calc((44px - var(--gap))*1000),29vh))}
      }
      .pip-toggle svg{width:22px;height:22px;transform:translate(9px,-9px)}
      .pip-toggle:is(:active,[aria-pressed=true]){opacity:1}
      .pip-toggle[aria-pressed=true] .window{fill:currentColor}
      .pip-toggle[hidden]{display:none}
      .utility,.utility-shade,.utility-grid{position:absolute;pointer-events:auto}
      .thumb-zone{position:absolute;transform:translate(-50%,-50%);pointer-events:auto;touch-action:none;display:grid;place-items:center;z-index:2}
      .thumb-zone.guide{color:white;font:600 13px system-ui}
      .thumb-zone.guide::before{content:"";position:absolute;inset:0;margin:auto;width:var(--guide);height:var(--guide);box-sizing:border-box;border-radius:50%;background:#24465099;border:1px dashed white;pointer-events:none;z-index:-1}
      .utility{padding:0;display:grid;place-items:center;border-radius:50%;border:1px solid #cfd2d5a6;background:#26292b99;transform:translate(-50%,-50%)}
      .utility:active,.utility[aria-expanded=true]{background:#606970de;border-color:#ffffff}
      .utility-shade{inset:0;pointer-events:none;z-index:20}
      .utility-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:5px;padding:7px;border-radius:20px;background:#26292bed;box-shadow:0 2px 9px #1b1c1d55}
      .utility-grid button{position:static;transform:none;width:var(--cell);height:var(--cell);background-color:#42474c80}
      .utility[hidden],.utility-shade[hidden]{display:none!important}
.hud{position:absolute;inset:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);pointer-events:none}
      .ctrl,.rune{pointer-events:auto;display:grid;place-items:center;padding:0;color:#f4d99a;border:2px solid #b38a45;border-radius:12px;background:radial-gradient(ellipse at 40% 25%,#4c4032,#211914 60%,#0b0907);box-shadow:inset 0 0 0 1px #2a1d0d,inset 0 0 0 3px #72502c,0 2px 5px #0009}
      .ctrl{position:absolute;transform:translate(-50%,-50%)}.ctrl.shortcut-label{font-size:10px;line-height:1.05;text-align:center;overflow-wrap:anywhere;padding:2px;box-sizing:border-box}.ctrl.held,.rune.on{color:#fff2bd;border-color:#f6d68b;box-shadow:inset 0 0 8px #aa752c,0 0 7px #f2bd5755;opacity:1!important}.stick{border-radius:50%;background:radial-gradient(circle,#34291d99 0 50%,#21160dbb 51% 65%,#594427b3 66% 69%,#17120da0 70%);display:grid;place-items:center}.knob{width:43%;height:43%;border-radius:50%;border:1px solid #b38a45;background:radial-gradient(circle at 35% 30%,#987e51,#44301c);display:grid;place-items:center;pointer-events:none;will-change:transform}.knob svg{width:70%;height:70%;opacity:.85}.swipe{border-radius:18px;border-style:dashed}.runes{position:absolute;top:max(5px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);display:flex;gap:4px;pointer-events:none}.rune{width:29px;height:29px;opacity:.78}.rune svg{width:58%;height:58%}.panel{position:absolute;z-index:4;top:45px;left:50%;transform:translateX(-50%);width:min(300px,90vw);max-height:calc(100% - 55px);overflow:auto;pointer-events:auto;background:linear-gradient(145deg,#30251b,#16110e);border:2px solid #b38a45;border-radius:10px;box-shadow:0 4px 18px #000b;color:#e9d9bb;padding:12px;touch-action:pan-y;font-size:12px}.panel h2{margin:0;font-family:Georgia,serif;color:#f4d99a;font-size:17px;letter-spacing:.5px}.panel label{display:block;margin:9px 0}.panel input[type=range]{display:block;width:100%;accent-color:#d5a954;touch-action:auto;margin:3px 0}.panel select{width:100%;background:#211910;color:#f4e0bd;border:1px solid #a37e42;border-radius:4px;padding:6px;touch-action:auto}.panel input[type=checkbox]{accent-color:#b38a45}.panel .line{display:flex;align-items:center;justify-content:space-between;gap:8px}.panel .line label{margin:5px 0}.panel .rune{width:34px;height:34px;flex-shrink:0}.panel details{border-top:1px solid #6b5133;margin-top:9px;padding-top:8px}.panel summary{cursor:pointer;color:#dbc28b}.panel .menu{background:#30251b;color:#f4d99a;border:1px solid #a37e42;border-radius:5px;padding:7px;touch-action:manipulation}.panel .hint{font-size:11px;line-height:1.4;color:#bfb198}.panel .status{font-size:11px;color:#e3c47d;line-height:1.4;white-space:pre-line;margin:7px 0}.menulabel{position:absolute;bottom:6%;font-size:9px;pointer-events:none}.hud.idle .ctrl:not(.held){opacity:.20!important}.editing .ctrl{outline:2px dashed #efcf7d;opacity:1!important}[hidden]{display:none!important}
      .eui-copy{position:absolute;pointer-events:auto;z-index:26;bottom:calc(6px + env(safe-area-inset-bottom));left:calc(8px + env(safe-area-inset-left));width:260px;padding:8px;background:#26292bf5;color:#fafafa;border:1px solid #a6abae;border-radius:14px;font:13px/1.35 system-ui;text-align:center}
      .eui-copy [hidden]{display:none!important}
      .finishing textarea,.eui-copy textarea{width:100%;font:16px monospace;user-select:text;-webkit-user-select:text;-webkit-touch-callout:default}
      .eui-copy button.menu[aria-label="Split codes"]{flex:2;font-size:14px}
      .eui-copy .fg-row{margin-top:6px}
      .eui-copy button.menu{margin:0;min-width:0;width:auto;height:44px;flex:1;padding:0;touch-action:manipulation;border:1px solid #85898e;border-radius:9px;font:600 17px system-ui;background:#40454b;color:white}
      .eui-copy button.menu.suggested{background:#f0f2f4;color:#202326}
      .eui-copy button:active{opacity:.7}
      .fg-row{display:flex;gap:5px}
      .panel .menu.ct-tile.ct-painted[aria-pressed=false]{opacity:.32!important}
      .chatnotice{position:absolute;top:54px;left:50%;transform:translateX(-50%);width:min(430px,85vw);background:#211910ed;border:1px solid #b38a45;border-radius:7px;padding:10px;min-height:44px;color:#f4e0bd;font-size:14px;pointer-events:auto;z-index:5;line-height:1.35}.chatnotice button{background:#30251b;border:1px solid #b38a45;border-radius:5px;color:#f4d99a;padding:6px;margin:3px;touch-action:manipulation}.runes{z-index:7}:host(.wow-simple) .rune{width:38px;height:38px;opacity:.86}:host(.wow-simple) .runes{gap:6px}:host(.wow-simple) .panel{top:49px;width:min(365px,92vw);max-height:calc(100% - 57px);font-size:13px}:host(.wow-simple) .panel .menu{min-height:34px}:host(.wow-simple) .panel summary{padding:5px 0}.cameraGuide{position:fixed;pointer-events:none;border:2px dashed #e5ca89;background:#d5ad4320;color:#fff0c5;display:grid;place-items:center;font-size:14px;text-shadow:0 1px 3px black;z-index:3;border-radius:8px}
      :host(.wow-simple) .ctrl,:host(.wow-simple) .rune{background:#26292b;border:1.5px solid #e4e6e8;box-shadow:none;border-radius:50%;color:#fff}
      :host(.wow-simple) .ctrl.held,:host(.wow-simple) .rune.on{background:#5e676e;border-color:#ffffff;color:#ffffff;opacity:1!important;box-shadow:none}
      :host(.wow-simple) .stick{background:#26292b88;border:1.5px solid #cfd2d5}
      :host(.wow-simple) .knob{background:#606970;border:1px solid #cfd2d5;will-change:auto}
      :host(.wow-simple) button svg{filter:none}
      :host(.wow-simple) .runes>.rune{width:40px;height:40px;opacity:.78}
      :host(.wow-simple) .panel{top:52px;width:min(440px,92vw);max-height:calc(100% - 60px);background:#26292b;border:1px solid #a6abae;box-shadow:none}
      :host(.wow-simple) .panel .menu{min-height:40px}
      :host(.wow-simple) .panel .menu,:host(.wow-simple) .panel :is(input,select,textarea){background:#393e42;color:#f5f5f2;border-color:#a6abae}
      :host(.wow-simple) .rune.toolbar-toggle::before,:host(.wow-simple) .chatnotice{background:#26292be0;border-color:#cfd2d588;color:#f5f5f2}
      :host(.wow-simple) .hud .ctrl.stick:is(.run-ready,.run-locked)::after{content:"";position:absolute;top:0;left:50%;transform:translate(-50%,-40%);width:24px;height:24px;border-radius:50%;background:#25292de8 url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='1.8'%3E%3Crect x='6' y='10' width='12' height='10' rx='2'/%3E%3Cpath d='M8 10V8a4 4 0 0 1 8 0v2m-4 4v3'/%3E%3C/svg%3E") center/20px no-repeat;pointer-events:none}
      :host(.wow-simple) .hud .ctrl.stick:is(.run-ready,.run-locked){opacity:1!important}
      :host(.wow-simple) .hud .ctrl.ct-quiet:not(.stick){background:transparent;border:0}
      :host(.wow-simple) .hud .ctrl.ct-quiet{background:none;border:0;color:#f1f3f5;box-shadow:none;border-radius:50%}
      :host(.wow-simple) .hud .ctrl.ct-quiet svg{width:64%;height:64%;stroke-width:1.25;opacity:.82;filter:drop-shadow(0 1px 1px #14171a)}
      :host(.wow-simple) .hud .ctrl.ct-quiet.stick{background:#20252a18;border:1px solid #e3e7eb88}
      :host(.wow-simple) .hud .ct-quiet .knob{background:radial-gradient(circle,#e2e6e8ad 0 18%,transparent 21%);border:0;box-shadow:none}
      :host(.wow-simple) .hud .ct-quiet .knob svg{display:none}
      :host(.wow-simple) .hud .ctrl.ct-quiet:is(:active,.held){opacity:1!important;background:#30343855}
      :host(.wow-simple) .hud .ctrl.ct-quiet:is(:active,.held) svg{opacity:1}
      :host(.wow-simple) .hud>.utility{background:none;border:0;box-shadow:none}
      :host(.wow-simple) .hud>.utility svg{width:65%;height:65%;stroke:#edf0f2;opacity:.78;filter:drop-shadow(0 1px 1px #14171a)}
      :host(.wow-simple) .hud>.utility:is(:active,[aria-expanded=true],[aria-pressed=true]){background:#bccbd144;outline:1px solid #edf0f2}
      :host(.wow-simple) .hud>.utility.utility-right[aria-pressed=true]{background:#355b50a6;outline:1.5px solid #b1e9ce;box-shadow:0 0 7px #b1e9ce55}
      :host(.wow-simple) .hud>.utility.utility-right[aria-pressed=true] svg{stroke:#e5fbef;opacity:1}
      .utility:disabled{opacity:.35;pointer-events:none}
      .context-hint{position:absolute;top:45px;left:50%;transform:translateX(-50%);color:#e4f5fa;background:#0c1722bf;border-radius:4px;padding:3px 7px;font-size:10px;pointer-events:none;white-space:nowrap;z-index:2}
      .panel .menu:disabled{opacity:.45}
      :host(.settings-open) .hud{visibility:hidden;pointer-events:none}:host(.settings-open.layout-preview) .hud{visibility:visible;pointer-events:none}
      :host(.settings-open) .hud .ctrl{pointer-events:none}
      .runes.toolbar-collapsed>.rune:not(.toolbar-toggle):not(.toolbar-done){display:none!important}
      :host .runes>.rune.toolbar-toggle{position:relative;order:10;width:44px!important;height:40px!important;flex-shrink:0;opacity:.82!important;color:#fff!important;background:none!important;border:0!important;box-shadow:none!important;touch-action:none}
      .runes.toolbar-collapsed>.rune.toolbar-toggle{opacity:.58!important}
      .rune.toolbar-toggle::before{content:'';position:absolute;width:28px;height:17px;border:1px solid #ffffff45;border-radius:10px;background:#171717a0;pointer-events:none}
      .rune.toolbar-toggle svg{position:relative;width:15px;height:15px;filter:none;pointer-events:none}
      .rune.toolbar-toggle:focus-visible{outline:2px solid #fff;outline-offset:-4px}
      :host(.wow-simple) .hud .ctrl.ct-quiet svg,:host(.wow-simple) .hud .utility svg,.pip-toggle svg,.rune svg{filter:drop-shadow(0 1px 1px #0a0d11db) drop-shadow(0 0 2px #11182085)}
      :host(.wow-simple) .hud .ctrl.ct-quiet.ct-edge svg{filter:drop-shadow(0 0 .65px #10150fee) drop-shadow(0 0 .65px #10150fee) drop-shadow(0 1px 1px #10150fcc)}
      :host(.wow-simple) .hud .ctrl.ct-quiet.stick{transition:background-color 105ms,border-color 105ms}
      :host(.wow-simple) .hud .ctrl.ct-quiet.movement-stick{background:#20252a24;border:1.5px solid #e2e6e8c9;box-shadow:0 0 0 1px #10151b80}
      :host(.wow-simple) .hud .ctrl.ct-quiet.movement-stick .knob{background:radial-gradient(circle,#e6eaeddb 0 32%,#10151b88 33% 38%,transparent 41%);border:0}
      :host(.wow-simple) .hud .ctrl.ct-quiet.movement-stick.moving{background:#30363a39;border-color:#f1f3f5e0}
      :host(.wow-simple) .hud.idle .ctrl.movement-stick:not(.held){opacity:.48!important}
      :host(.wow-simple) .hud .ctrl.ct-quiet.movement-stick.run-locked{border-color:#a6dfc9}
      .autorun-toggle{position:absolute;transform:translate(-50%,-50%);display:grid;place-items:center;border-radius:50%;padding:0;pointer-events:auto;touch-action:none;border:1px solid #d1d7dbc4;background:#252b3052;color:#eef1f2;box-shadow:0 0 0 1px #14181a50;z-index:2}
      .autorun-toggle svg{width:57%;height:57%;filter:drop-shadow(0 1px 1px #111a)}
      .autorun-toggle[aria-pressed=true]{background:#356553be;border-color:#afebd1;color:#edfff6}
      .autorun-toggle[hidden],:host(.zones-open) .autorun-toggle,:host(.settings-open) .autorun-toggle{display:none!important}
      :host(.wow-simple) .hud .ctrl.ct-quiet.stick.moving{transition:none}
      :host(.wow-simple) .hud .ctrl.ct-quiet.stick.run-locked::after{top:27%;width:19px;height:19px;background-size:16px;transform:translate(-50%,-50%)}
      .zone-tools{position:absolute;top:max(5px,env(safe-area-inset-top));pointer-events:auto;color:#f2f5f6;background:#222c32ed;border:1px solid #83919a88;z-index:12;border-radius:14px;font-size:13px}
      .zone-tools{left:50%;transform:translateX(-50%);display:flex;gap:5px;align-items:center;padding:4px;max-width:96vw;flex-wrap:wrap}
      .zone-tools button.menu{width:auto;min-width:40px;padding:6px;min-height:40px;background:#435158;color:white;border-radius:10px;border:0;font-size:14px}
      .hud .ctrl[hidden],.zone-tools[hidden],.thumb-zone[hidden]{display:none!important}
      :host(.zones-open) .runes,:host(.zones-open) .ctrl{display:none!important}
      :host(.zones-open) .hud{pointer-events:auto;touch-action:none}
      :host(.zones-open) .thumb-zone{touch-action:none}
      .thumb-zone.guide.chosen::before{border:2px solid #a6eed8;background:#34645499}
    `;sh.append(css);hud=make('div','hud');sh.append(hud);config.forEach(makeControl);
    function iconButton(icon,label,fn){const e=make('button','rune');e.type='button';setIcon(e,icon,label);
      let touch=null,lastTouch=-Infinity;
      e.addEventListener('touchstart',ev=>{if(e.disabled||ev.changedTouches.length!==1)return;const t=ev.changedTouches[0];touch={id:t.identifier,x:t.clientX,y:t.clientY};ev.stopPropagation();},{passive:true});
      e.addEventListener('touchcancel',()=>{touch=null;},{passive:true});
      e.addEventListener('touchend',ev=>{const t=Array.from(ev.changedTouches).find(v=>touch&&v.identifier===touch.id);if(!t)return;const d=Math.hypot(t.clientX-touch.x,t.clientY-touch.y);touch=null;if(ev.cancelable)ev.preventDefault();ev.stopPropagation();lastTouch=performance.now();if(!e.disabled&&d<12)fn();},{passive:false});
      e.addEventListener('click',ev=>{if(performance.now()-lastTouch<450){ev.preventDefault();return;}if(!e.disabled)fn();});return e;}
    // Anchor to the centered 1360 x 640 stream, independently of the HUD safe insets.
    const shade=make('div','utility-shade'),grid=make('div','utility-grid');
    const packPath='M12 9V8a4 4 0 0 1 8 0v1M5 24V15q0-6 6-6h10q6 0 6 6v9q0 4-4 4H9q-4 0-4-4ZM5 15q11 6 22 0M14 18v4h4v-4';
    function utility(label,path,run){
      const button=iconButton('grid',label,()=>{if(canControl()&&!edit&&!bag.hidden)run();});
      button.className='utility';button.innerHTML=spellOutline(['','#f5f5f2',path]);return button;
    }
    function shortcut(key){
      closeUtilities();
      if(keyOwners.has(key))return;
      const wasOpen=openPanel;
      keyPress(key)(true);
      if(keyOwners.has(key))switchPanel(wasOpen===key?'':key);
    }
    const bag=utility('Toggle all bags',packPath,()=>shortcut('B'));
    const menu=utility('Micro menu','M5 7H27M5 16H27M5 25H27',()=>{
      shade.hidden=!shade.hidden;menu.setAttribute('aria-expanded',String(!shade.hidden));
    });
    closeUtilities=()=>{shade.hidden=true;menu.setAttribute('aria-expanded','false');};
    closeUtilities();
    for(const [label,key,path] of [
      ['Character','C','M10 12A6 6 0 1 1 22 12A6 6 0 1 1 10 12ZM4 27Q5 20 16 20T28 27Z'],
      ['Spellbook','P','M16 9Q10 5 3 7V25Q10 23 16 27Q22 23 29 25V7Q22 5 16 9V27M7 12L12 13M7 16L12 17M20 13L25 12M20 17L25 16'],
      ['Talents','N','M12 4H20V11H12ZM16 11V16M8 21V16H24V21M4 21H12V28H4ZM20 21H28V28H20Z'],
      ['Inventory bags','B',packPath],
      ['Quest log','L','M9 4H26Q30 4 29 10H23V24Q23 28 19 28H6Q2 28 3 22H17Q16 28 20 28M7 22V8Q7 4 11 4M23 10Q23 4 26 4M15 9V15M15 18V18.4'],
      ['World map','M','M3 8L12 4L20 8L29 4V24L20 28L12 24L3 28ZM12 4V24M20 8V28'],
      ['Social','O','M6 12A5 5 0 1 1 16 12A5 5 0 1 1 6 12ZM2 26Q3 19 11 19T20 26ZM20 8A5 5 0 1 1 21 17M22 20Q29 20 30 26H24']
    ])grid.append(utility(label,path,()=>{if(!shade.hidden)shortcut(key);}));
    shade.append(grid);hud.append(bag,menu,shade);
    // Only the menu grid owns input. Dismiss outside without eating the first swipe.
    for(const type of ['touchstart','pointerdown','click'])window.addEventListener(type,ev=>{
      if(!shade.hidden&&!ev.composedPath().includes(root))closeUtilities();
    },{capture:true,passive:true});
    const bar=make('div','runes toolbar-collapsed');
    let toolbarExpanded=false;
    const toolbarToggle=iconButton('down','Show Cloud Touch toolbar',()=>{toolbarExpanded=!toolbarExpanded;syncToolbar();});
    toolbarToggle.classList.add('toolbar-toggle');
    const escape=make('button','utility utility-escape');escape.type='button';
    escape.innerHTML=spellOutline(['','#f5f5f2','M6 27V14a10 10 0 0 1 20 0v13M11 29V15Q11 13 13 12L21 8V26ZM14 20v.35']);
    escape.setAttribute('aria-label','Escape');escape.title='Escape';
    // Same immediate, deduplicated input route for Escape and auto-run.
    function bindInstantControl(button,available,activate){
      let pointerAt=-Infinity,touchFallback=false,activatedAt=-Infinity;
      const press=()=>{if(!available())return;activatedAt=performance.now();activate();};
      const route={
        down(ev){if(!available()||ev.button>0)return;ev.preventDefault();ev.stopPropagation();pointerAt=performance.now();if(!touchFallback)press();},
        touchDown(){if(!available()||performance.now()-pointerAt<250||touchFallback)return;touchFallback=true;press();},
        touchEnd(){touchFallback=false;pointerAt=-Infinity;},
        end(){},move(){}
      };
      buttonRoutes.set(button,route);
      button.addEventListener('pointerdown',route.down);
      button.addEventListener('pointerup',route.end);
      button.addEventListener('click',ev=>{ev.preventDefault();if(performance.now()-activatedAt>=450)press();});
    }
    bindInstantControl(escape,()=>!escape.hidden&&canControl()&&!edit&&!escape.disabled,escapePress);
    autoButton=make('button','autorun-toggle');autoButton.type='button';autoButton.hidden=true;hud.append(autoButton);
    bindInstantControl(autoButton,()=>!autoButton.hidden&&canControl()&&!edit&&!openPanel&&!rightMode&&settings.autoRunButton,toggleAuto);
    paintAuto();
    function syncAutoButton(){
      const mv=nodes.get('move');
      autoButton.hidden=!settings.autoRunButton||!canControl()||edit||!!openPanel||rightMode||!mv||mv.hidden;
      if(autoButton.hidden)return;
      const r=hud.getBoundingClientRect(),x=parseFloat(mv.style.left),y=parseFloat(mv.style.top),d=parseFloat(mv.style.width);
      const size=Math.min(48,Math.max(44,d*.48)),gap=d/2+size/2+8,dir=settings.leftHanded?-1:1;
      let ax=x+dir*gap,ay=y-d*.22;
      if(ax-size/2<0||ax+size/2>r.width)ax=x-dir*gap;
      if(ax-size/2<0||ax+size/2>r.width){ax=x;ay=y-gap;}
      Object.assign(autoButton.style,{left:hudCenter(r.width,ax/r.width*100,size)+'px',top:hudCenter(r.height,ay/r.height*100,size)+'px',width:size+'px',height:size+'px'});
      paintAuto();
    }
    useButton=iconButton('mouseright','Toggle right-click for items',()=>{
      if(useButton.hidden||!canControl()||edit)return;
      const next=!rightMode;
      reset('right-toggle');
      armUse(next);layout();
    });
    useButton.className='utility utility-right';
    hud.append(escape,useButton);
    useResult=make('div','use-result');useResult.setAttribute('role','status');useResult.setAttribute('aria-label','Inventory input status');
    sh.append(useResult);armUse(false);
    function syncRightToggle(){
      const unavailable=profile!=='wow'||!canControl()||edit;
      escape.hidden=useButton.hidden=unavailable;
      escape.disabled=useButton.disabled=unavailable;
    }
    const thumb=createThumbZones(hud,sh,sync,()=>{controls.thumbGuide.checked=false;});
    syncUtilities=()=>{
      syncRightToggle();
      syncAutoButton();
      thumb.render();
      bag.setAttribute('aria-pressed',String(openPanel==='B'));
      bag.hidden=menu.hidden=!(profile==='wow'&&settings.ctUtilities&&enabled&&visible&&!edit&&panel?.hidden);
      if(bag.hidden)closeUtilities();
      if(bag.hidden&&escape.hidden)return;
      const r=hud.getBoundingClientRect(),scale=Math.min(innerWidth/1360,innerHeight/640);
      const x=innerWidth/2-(r.left||0),y=innerHeight/2+280*scale-(r.top||0);
      const side=Math.min(60*scale,Math.max(30,52*scale)),cell=Math.max(44,side);
      // Right-click sits beside the backpack; Escape sits after the native
      // utility slots, before the warrior-proc icons. Do not cover the latter.
      for(const [button,col,designSize] of [[bag,-140,44],[menu,-86,52],[escape,148,48],[useButton,-185,44]]){
        const size=Math.min(side,designSize*scale);
        Object.assign(button.style,{left:(x+col*scale)+'px',top:y+'px',width:size+'px',height:size+'px'});
      }
      grid.style.setProperty('--cell',cell+'px');
      grid.style.left=Math.max(0,Math.min(r.width-4*cell-29,x-86*scale-2*cell-14))+'px';
      grid.style.top=Math.max(0,y-side/2-2*cell-27)+'px';
    };
    function syncToolbar(){
      setToolbarExpanded(bar,toolbarToggle,toolbarExpanded);
      modeHint.hidden=visible||!panel.hidden||!toolbarExpanded;
    }
    const power=iconButton('power','Connect controller',()=>{toggle(!enabled);toolbarExpanded=false;sync();});
    const eye=iconButton('eye','Hide controls / native touch',()=>{reset();edit=false;visible=!visible;hud.hidden=!visible;hud.classList.remove('editing');panel.hidden=true;toolbarExpanded=false;sync();});
    const gear=iconButton('gear','Touch settings',()=>{reset('settings');panel.hidden=!panel.hidden;toolbarExpanded=false;sync();});
    const modeHint=make('div','context-hint');modeHint.hidden=true;sh.append(modeHint);
    const notice=make('button','chatnotice');
    notice.hidden=true;notice.type='button';notice.setAttribute('aria-live','polite');sh.append(notice);
    let lastGame=null,retryGame=null,noticeTimer;
    function message(text,retry=null){
      retryGame=retry;notice.textContent=text;notice.hidden=false;
      clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>{notice.hidden=true;retryGame=null;},retry?12000:5000);
    }
    async function replay(last,manual=false){
      if(document.hidden||!canReplay(last))return;
      try{await last.video.play();}
      catch(_){
        if(document.hidden||!canReplay(last))return;
        if(manual)message('Playback paused. Use the GeForce NOW resume control.');
        else message('Tap to resume video',()=>replay(last,true));
      }
    }
    notice.addEventListener('click',()=>{notice.hidden=true;const retry=retryGame;retryGame=null;retry?.();});
    const pip=iconButton('grid','Picture in Picture',()=>toggleWindow());
    pip.className='pip-toggle';
    pip.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="3"/><path d="M6 8l4 4m-4 0h4V8"/><rect class="window" x="13" y="12" width="6" height="5" rx="1"/></svg>';
    sh.append(pip);
    rightMarker=make('div','right-click-marker');rightMarker.hidden=true;rightMarker.setAttribute('aria-hidden','true');sh.append(rightMarker);
    let selected=null,mirror=null;
    const modeEvents=['enterpictureinpicture','leavepictureinpicture','webkitpresentationmodechanged','emptied'];
    function refreshWindow(event){
      const active=!!selected&&floating(selected,document);
      pip.setAttribute('aria-pressed',String(active));
      pip.title=active?'Return to game':'Picture in Picture';
      if(!active&&selected&&(event||!pip.disabled)){
        for(const name of modeEvents)selected.removeEventListener?.(name,refreshWindow);
        selected=null;
      }
    }
    refreshWindow();
    async function toggleWindow(){
      if(pip.disabled)return;
      notice.hidden=true;retryGame=null;
      if(selected&&floating(selected,document)){
        pip.disabled=true;
        try{
          if(document.pictureInPictureElement===selected&&document.exitPictureInPicture)
            await document.exitPictureInPicture();
          else if(selected.webkitSetPresentationMode)selected.webkitSetPresentationMode('inline');
          else message('Use the floating window’s return button.');
        }catch{message('Use the floating window’s return button.');}
        finally{pip.disabled=false;refreshWindow();}
        return;
      }
      refreshWindow();
      const {video,canvas}=mirror?.active?{video:mirror.video}:gameSurface();
      if(document.pictureInPictureEnabled===false)return message('Picture in Picture is blocked on this page.');
      if(!video){
        if(!canvas?.captureStream)return message('Wait for a compatible game stream, then try again.');
        pip.disabled=true;
        message('Preparing floating video…');
        mirror=canvasPlayer(canvas,sh,
          ()=>{pip.disabled=false;message('Tap to open the floating video',toggleWindow);},
          ()=>{pip.disabled=false;message('This stream cannot open in Picture in Picture.');});
        return;
      }
      if(video.readyState<2||video.paused)return message('Wait for gameplay to resume and try again.');
      reset('pip');pip.disabled=true;selected=video;
      for(const name of modeEvents)video.addEventListener?.(name,refreshWindow);
      try{
        if(!await floatGame(video,document)){
          mirror?.close();
          message('Picture in Picture unavailable for this stream. Keep Safari open.');
        }
      }finally{pip.disabled=false;refreshWindow();}
    }
    function leaving(){
      const video=playingGame();
      if(liveGame(video))lastGame={video,stream:video.srcObject};

      notice.hidden=true;retryGame=null;
    }
    function returning(){
      if(document.hidden)return;
      hitAt=-Infinity;layout();refreshFade();refreshWindow();
      const last=lastGame;lastGame=null;
      if(last)replay(last);
    }
    document.addEventListener('visibilitychange',()=>document.hidden?leaving():returning());
    window.addEventListener('pagehide',leaving);
    window.addEventListener('pageshow',returning);
    bar.append(power,eye,gear,toolbarToggle);sh.append(bar);
    panel=make('div','panel');panel.hidden=true;const head=make('div','line');head.append(make('h2','','Touch controls · v1.1.250'),iconButton('close','Close settings',()=>{panel.hidden=true;sync();}));panel.append(head);status=make('div','status');panel.append(status);

    const euiCopy=createEuiCopy(sh,sync);panel.append(euiCopy.start,euiCopy.xpOnly);
    // EUI replaces the entire font table on import and omits the fixed tooltip anchor.
    const finishCommands={
      questEdge:'/run local e=EllesmereUI local d=e.GetFontsDB() local m=d.moduleFonts or {} d.moduleFonts=m local q=e.GetModuleFontEntry("questTracker") if not q then q={folder="EllesmereUIQuestTracker"} m[#m+1]=q end q.outline="thick"',
      bagTip:'/run if not CTBagTip then CTBagTip=1 GameTooltip:HookScript("OnShow",function(t)local o=t:GetOwner() if o and o.GetBagID and not InCombatLockdown() then t:ClearAllPoints() t:SetPoint("TOPLEFT",UIParent,"TOPLEFT",16,-245) end end) end',
      flightLayout:'/run local d=EllesmereUIDB local p=EllesmereUI.GetActiveProfileData() if p then p.shardTransferPos={centerX=-180,centerY=235} end d.flightTimer=d.flightTimer or {} d.flightTimer.pos={point="CENTER",relPoint="CENTER",x=-180,y=180} d.flightTimer.width=200',
      worldTip:'/run local p=EllesmereUI.GetActiveProfileData() if p then p.tooltipFixedPos={centerX=466,centerY=-15} EllesmereUIDB.tooltipFontScale=.9 end'
    };
    const finishing=make('details','finishing');
    finishing.append(make('summary','','EUI finishing touches'),
      make('p','','Copy one command at a time. Outside combat, paste into WoW chat, review and press Enter. Run /reload after the quest, world tooltip or flight timer changes, before applying bag comparisons.'));
    const finishStatus=make('p'),manualCommand=make('textarea');
    finishStatus.setAttribute('role','status');manualCommand.setAttribute('aria-label','WoW chat command');
    manualCommand.readOnly=true;manualCommand.rows=4;manualCommand.hidden=true;
    for(const [key,title,hint] of [
      ['questEdge','Copy quest outline','Thicker quest tracker text across profiles sharing EUI fonts.'],
      ['worldTip','Copy world tooltip position','Fixed tooltips in the upper-right-center, away from combat slots (90% text scale). Requires EUI custom tooltips with Anchor to Cursor off.'],
      ['flightLayout','Copy upper timer positions','Stack the world refresh and flight timers in the upper-left-center lane, below friend notifications. Learned flight times are preserved.'],
      ['bagTip','Copy left bag tooltip command','Session only. Move supported bag tooltips below chat on the left. Apply last. Reloading clears this command.']
    ]){
      const copy=action(title,async()=>{
        const value=finishCommands[key];
        manualCommand.hidden=true;finishStatus.textContent='';
        try{
          await navigator.clipboard.writeText(value);
          finishStatus.textContent='Copied. Close settings and paste into WoW chat.';
        }catch{
          finishStatus.textContent='Select and copy this command manually.';
          manualCommand.value=value;manualCommand.hidden=false;manualCommand.focus?.();manualCommand.select?.();
        }
      });
      copy.setAttribute('aria-label',title);
      finishing.append(make('p','',hint),copy);
      copy.addEventListener('click',()=>{finishing.insertBefore(finishStatus,copy.nextSibling);finishing.insertBefore(manualCommand,finishStatus.nextSibling);});
    }
    finishing.append(finishStatus,manualCommand);
    panel.append(finishing);
    const setup=make('details','finishing');
    setup.append(make('summary','','Bindings & quest navigation'),
      make('p','','Out of combat: copy, close settings, paste into WoW chat and press Enter. These commands overwrite only the listed keys in the active binding set. Keep native gamepad movement, jump and interact.'));
    const setupStatus=make('p'),setupCopy=make('textarea');
    setupStatus.setAttribute('role','status');setupCopy.setAttribute('aria-label','Manual setup copy');setupCopy.readOnly=true;setupCopy.hidden=true;setupCopy.rows=4;
    function setupButton(label,value,hint){
      const button=action(label,async()=>{
        const code=value();
        setupCopy.hidden=true;
        if(!code){setupStatus.textContent='Resolve conflicting or duplicate slot keys in Right thumb before importing.';return;}
        try{await navigator.clipboard.writeText(code);setupStatus.textContent=hint;}
        catch{setupCopy.value=code;setupCopy.hidden=false;setupCopy.focus?.();setupCopy.select?.();setupStatus.textContent='Select all and copy manually. '+hint;}
      });
      button.setAttribute('aria-label',label);setup.append(button);
    }
    setupButton('Copy ability keybindings',keyImport,'Paste into WoW chat. Binds all 12 combat and 2 consumable slots.');
    setupButton('Copy bag and menu keybindings',()=>menuImport,'Paste into WoW chat. Binds B, C, P, N, L, M, O.');
    setup.append(make('p','','Follow The Arrow: v34 hides the EUI quest tracker. Enable FTA and use /fta. Move the arrow above a narrow, text-only panel immediately left of the minimap, with the panel top aligned to the map. Hide completed/upcoming steps and lock both. Disable the quest item popup if it covers controls. If FTA is absent or you prefer the EUI tracker, use Restore EUI quest tracker below.'));
    const trackerOff='!EUI_'+'TovxZPnmqWFrPd2gmG4PekqyiDkfmTZ03KTvWQvi5kjZxz4)EVtYX44(AFc29oD7D7D(TvMHKJmTHRKYOjRm9j2lLm4NxReceMtT03wzcgsuqEAEoZm7CMOkNLNSYetO55kPbYimImtiyMdmnB3YVvXm2enn73mn(8qYF(iZqctstfS85q0EKJCdpLl42lynfNOxmRmJiLkd3c9g8GbaGlTazYxxVz5INtWe0mX6)HoGCw(qyVWj4FViFiO3KByVwW47lSYGH9NGnq6(hfLfuzVpf4snIy5wbBUsA3YVYKbOHGdE6Vyzw(XorgtYQmw1H1kZ)J2liOUE)GNBlKHXU4dQj)c98ZT7EWq9bwOvN2voVvQBZ0kHiLQHEQaxAqS(WStZz6oZwmPYWEsWVELQZ3AVadVRqa7ub1y4znKJQR(pvYo(qeyKBqtCqnybcIRbpHGHEJecPP5CM0o7(UpQf9N5AWP((SnjlN(4lUw5EWPkHYDlr0VRwaz)7Afqs9kbwzyV6XDBH6KBqCV1pB(i7mShZYGQohVe8C4qmoEYDIfDjWHzmkCS)uP5f14fDWn5hmUL91w7MTogal3i3AVnlw0rrDzXspQVN1aJzIQ8fUK5)AY6bWLjCdKYeQtoJwW)O4dCmnQ6HnY5Hn6m2bR)IXFbcBxLgTz8wWX1h4MQ0sWmHLwLbyVD7Mt8sQ2YPILhkvABI77XmbUxb39vLMbhQ3(l',trackerOn='!EUI_'+'TovxZPnmqWFrPdYagq8ucfimKoLcM2z6BY2ky1kKCLK5Rm8FV3j5yiUV2NGDVt3E3ENFBPDa9a3yfALQ74L2Eu35so8ZRvsjcZzo2BlTKbunKNrKZTtpLjRY55jlTXuwEUwzHmI6sNkLC7EUHVDX3Q4wxIHL9BUbFEe9pFKzaLRyPsFviDOhewrQqkCNXAkpYoBxAhsl1wHd6n4b9bGq5aYKVUA9I5pNGjy4Yv)dnHEs9quNOX4FpREG0z8vSxl4IDfofzqVXydKU7rzzbt15teFQDPoHtYNPvUnIlCfbneCWt)fpZjo0kYiAwL1P3VsB)F0EesD9(Hi3vOII9X7xt(f2PNVV7bdneyUrFCB5S7sDtMrlLPmd0tf4sdI1dMDwo30A2IPvw(tsXLlmt(g3zy49fcyNizwRiRHCyD1)Pw1Yh6cg5A0e7xdMJG4AWtiyqWiHqgwUGRCtd7(zEx)g9NfgWP((01jlM84l(w5wWjAP2FlrnVRgHU7DTi00GsGvg1PEC3uOp6he)BdZwiYwl)XSmOQZWlHahoeJIhFJyEBcCygHchhovAErnEElCt(Kr3zF3RDZwhdGLBOFTFplw0HDBZILEyVaRfgZeD5lcLFv1H6ca4YeUbs5s9rVrlfFu8(EMgvdWg5cWgDg5H1FXeUaHTR2G2mEl456bCt0gfyMWsRYcSxVE1lEjZ4em5I9LAJlX)9yMe3RG7(Q2WHd1R)fa';
    setupButton('Copy FTA tracker replacement',()=>trackerOff,'Paste in EUI > Profiles & Presets > Import Profile. Applies only the disabled quest tracker settings.');
    setupButton('Restore EUI quest tracker',()=>trackerOn,'Paste in EUI > Profiles & Presets > Import Profile to restore the quest tracker.');
    setup.append(setupStatus,setupCopy);panel.append(setup);
    const versionButton=action('Copy installed version',async()=>{
      try{await navigator.clipboard.writeText('Cloud Touch WoW '+version);versionButton.textContent='Copied · paste in the WoW app';}
      catch{versionButton.textContent='Installed version '+version;}
    });
    panel.append(versionButton);

    const controls={};const sliderReadouts=new Map();
    function slider(label,k,min,max,step,host=panel){const l=make('label','',label);const i=make('input');i.type='range';i.min=min;i.max=max;i.step=step;i.value=settings[k];i.setAttribute('aria-label',label);const readout=make('span','','');const refresh=()=>{readout.textContent=i.value;i.setAttribute('aria-valuetext',i.value);};sliderReadouts.set(k,refresh);refresh();i.addEventListener('input',()=>{refresh();settings[k]=Number(i.value);if(k==='swipeGain')settings.sensitivity=settings.swipeGain;if(['size','opacity','wowMoveSize','wowJumpSize','cpDriveStickSize','cpWheelOpacity','cpWheelVisualScale','cpCombinedHeight','cpCombinedWidth'].includes(k))layout();});i.addEventListener('change',save);l.append(readout,i);host.append(l);controls[k]=i;}
    slider('Control size','size',.65,1.4,.05);slider('Control opacity','opacity',.2,1,.05);
    function select(label,k,values,host=panel){const l=make('label','',label);const e=make('select');e.setAttribute('aria-label',label);for(const [value,text] of values){const o=make('option','',text);o.value=value;e.append(o);}e.value=settings[k];e.addEventListener('change',()=>{reset();settings[k]=e.value;save();layout();sync();});l.append(e);host.append(l);controls[k]=e;}
    const editRow=make('div','line');const editButton=iconButton('edit','Move controls',()=>{reset();edit=!edit;visible=true;hud.hidden=false;hud.classList.toggle('editing',edit);panel.hidden=true;sync();});const resetButton=iconButton('reset','Reset control positions',()=>{if(!confirm('Reset all control positions and sizes?'))return;reset();settings.positions={};settings.controlScales={};save();layout();});const editLabel=make('span','','Move / reset layout');editRow.append(editLabel,editButton,resetButton);panel.append(editRow);
    const scaleDetails=make('details');scaleDetails.append(make('summary','','Individual control layout'));const scaleSelect=make('select'),scaleRange=make('input'),scaleLabel=make('label','','Selected control size');scaleSelect.setAttribute('aria-label','Control to resize');scaleRange.type='range';scaleRange.min='.6';scaleRange.max='1.6';scaleRange.step='.05';scaleRange.setAttribute('aria-label','Individual control size');scaleLabel.append(scaleRange);const positionX=make('input'),positionY=make('input');for(const [i,min,max,label] of [[positionX,3,97,'Horizontal position'],[positionY,6,94,'Vertical position']]){i.type='range';i.min=min;i.max=max;i.step=1;i.setAttribute('aria-label',label);}const xLabel=make('label','','Horizontal position'),yLabel=make('label','','Vertical position');xLabel.append(positionX);yLabel.append(positionY);scaleDetails.append(scaleSelect,scaleLabel,xLabel,yLabel,action('Reset selected control',()=>{if(resetIndividualLayout(scaleSelect.value)){reset();save();layout();refreshScaleEditor();}}));layoutWarning=make('div','hint','Layout overlap check');scaleDetails.append(layoutWarning);panel.append(scaleDetails);scaleDetails.addEventListener('toggle',()=>root.classList.toggle('layout-preview',scaleDetails.open));function refreshScaleEditor(){const selected=scaleSelect.value;scaleSelect.replaceChildren();for(const [id,,label] of config){const o=make('option','',label);o.value=id;scaleSelect.append(o);}if(config.some(c=>c[0]===selected))scaleSelect.value=selected;scaleRange.value=controlScale(scaleSelect.value);refreshPositionEditor();}function refreshPositionEditor(){const row=config.find(c=>c[0]===scaleSelect.value);if(!row)return;const p=displayPosition(row[0],row[3],row[4]);positionX.value=Math.round(Math.max(3,Math.min(97,p[0])));positionY.value=Math.round(Math.max(6,Math.min(94,p[1])));}scaleSelect.addEventListener('change',()=>{scaleRange.value=controlScale(scaleSelect.value);refreshPositionEditor();});for(const i of [positionX,positionY])i.addEventListener('input',()=>{if(setIndividualPosition(scaleSelect.value,Number(positionX.value),Number(positionY.value))){save();layout();}});scaleRange.addEventListener('input',()=>{if(setIndividualScale(scaleSelect.value,Number(scaleRange.value))){save();layout();}});
    function check(label,k,host){const l=make('label');const i=make('input');i.type='checkbox';i.checked=!!settings[k];i.addEventListener('change',()=>{reset();settings[k]=i.checked;config=activeConfig();save();layout();refreshFade();sync();});l.append(i,document.createTextNode(' '+label));host.append(l);controls[k]=i;}
    function group(label){
      const section=make('details');section.append(make('summary','',label));panel.append(section);return section;
    }
    const thumbGroup=group('Right thumb v32');
    thumbGroup.append(make('p','','Tap a slot to turn it on or off. Match bindings to WoW. Crossed-out slots pass touches through.'));
    check('Direct keys','thumbDirect',thumbGroup);
    check('Alignment guides · 10 s','thumbGuide',thumbGroup);
    thumb.editor(thumbGroup);
    const calibration=make('details');calibration.append(make('summary','','Advanced alignment'));
    thumbGroup.append(calibration);
    calibration.append(action('Restore iPhone · 0.96',()=>{
      Object.assign(settings,phone);
      for(const k of Object.keys(phone))controls[k].value=settings[k];
      save();sync();
    }));
    for(const [name,k,value,min,max,step] of [['Horizontal offset','thumbX',0,-100,100,1],['Vertical offset','thumbY',0,-100,100,1],['Grid scale','thumbScale',.96,.8,1.2,.01]]){
      if(settings[k]==null)settings[k]=value;
      slider(name,k,min,max,step,calibration);
    }
    const touch=group('Touch and camera');
    select('Camera mode','cameraMode',[['native','Native touch'],['screen','Screen swipe'],['swipe','Swipe pad'],['joystick','Camera stick']],touch);
    slider('Screen swipe gain','screenTurnGain',1,2.5,.05,touch);
    const advanced=make('details');advanced.append(make('summary','','Advanced touch settings'));touch.append(advanced);
    slider('Camera sensitivity','swipeGain',.4,4,.1,advanced);
    check('Invert vertical look','invertY',advanced);
    slider('Movement stick travel','moveTravel',.22,.55,.01,advanced);
    const clickCal=make('details');clickCal.append(make('summary','','Right-click calibration'));
    touch.append(clickCal);
    clickCal.append(make('p','','Default uses GeForce NOW coordinates. If clicks land left of your finger, increase Horizontal correction. Compare the optional touch marker against the game cursor.'));
    slider('Horizontal correction (%)','rightOffsetX',-8,8,.25,clickCal);
    slider('Vertical correction (%)','rightOffsetY',-8,8,.25,clickCal);
    check('Show calibration touch marker','rightClickMarker',clickCal);
    clickCal.append(action('Reset right-click calibration',()=>{
      settings.rightOffsetX=settings.rightOffsetY=0;
      settings.rightClickMarker=false;
      controls.rightOffsetX.value=controls.rightOffsetY.value=0;controls.rightClickMarker.checked=false;
      if(rightMarker)rightMarker.hidden=true;save();sync();
    }));
    const wowSettings=group('WoW controls');
    check('Backpack and menu','ctUtilities',wowSettings);
    check('Auto-run','autoRunButton',wowSettings);
    const runHelp=make('p','','Tap the running icon beside the joystick to start or stop. Or push past the top edge for 0.32 s and lift. Drag sideways to steer; tap or pull down to stop.');
    wowSettings.append(runHelp);
    check('Steer while running','wowSteerRun',wowSettings);
    check('Show Interact','wowInteract',wowSettings);
    select('Interact controller button','wowInteractBinding',[['2','X'],['3','Y'],['1','B'],['11','RS click'],['10','LS click'],['4','LB'],['5','RB'],['12','D-pad up'],['13','D-pad down'],['14','D-pad left'],['15','D-pad right']],wowSettings);
    check('Fade idle controls','fadeControls',wowSettings);
    check('Left-handed layout','leftHanded',wowSettings);

    sh.append(panel);document.body.append(root);
    visible=true;hud.hidden=false;layout();

    const done=iconButton('check','Finish editing',()=>{reset();edit=false;toolbarExpanded=false;hud.classList.remove('editing');layout();sync();});done.classList.add('toolbar-done');done.hidden=true;bar.append(done);
    function sync(){pip.hidden=edit||!panel.hidden||!visible;euiCopy.render();syncUtilities();controls.ctUtilities.parentElement.hidden=!(profile==='wow');for(const refresh of sliderReadouts.values())refresh();refreshScaleEditor();syncToolbar();modeHint.textContent='Native touch · tap eye to resume';root.classList.toggle('settings-open',!panel.hidden);
      const wow=isWoW(),nativeLook=wow&&settings.cameraMode==='native';
      thumbGroup.hidden=!(profile==='wow');wowSettings.hidden=!wow;
      controls.cameraMode.parentElement.hidden=!wow;
      controls.screenTurnGain.parentElement.hidden=profile!=='wow'||settings.cameraMode!=='screen';
      controls.swipeGain.parentElement.hidden=controls.invertY.parentElement.hidden=nativeLook;

      clickCal.hidden=!wow;
      controls.wowInteractBinding.parentElement.hidden=!settings.wowInteract;
      runHelp.hidden=profile!=='wow'||!settings.autoRunButton;
      controls.wowSteerRun.parentElement.hidden=!settings.autoRunButton;
      if(!fadingEnabled()||edit||!visible){hud.classList.remove('idle');clearTimeout(fadeTimer);fadeTimer=null;}power.classList.toggle('on',enabled);setIcon(power,'power',enabled?'Disconnect controller':'Connect controller');setIcon(eye,visible?'eye':'hidden',visible?'Native mouse / touch mode':'Resume gameplay controls');eye.setAttribute('aria-pressed',String(!visible));gear.classList.toggle('on',!panel.hidden);done.hidden=!edit;root.classList.toggle('wow-simple',isWoW());update();
    }
    let pausedPad=null;
    function handoff(){
      let physical=false;
      try{physical=profile==='wow'&&Array.from(native()||[]).some(p=>p&&p.connected!==false&&p!==pad);}catch(_){return;}
      if(physical&&!pausedPad){
        pausedPad={enabled,visible};reset('physical-controller');if(enabled)toggle(false);
        visible=false;hud.hidden=true;edit=false;hud.classList.remove('editing');
      }else if(!physical&&pausedPad){
        const prev=pausedPad;pausedPad=null;visible=prev.visible;hud.hidden=!visible;
        if(prev.enabled&&!enabled)toggle(true);
      }else return;
      sync();
    }
    for(const event of ['gamepadconnected','gamepaddisconnected','pageshow','focus'])window.addEventListener(event,ev=>{if(ev.isTrusted)setTimeout(handoff,0);});

    handoff();
    sync();refreshFade();
    // Keep normal lifecycle input safety; never inspect or resume GFN prompts.
    window.addEventListener('pageshow',ev=>{if(ev.persisted)reset('bfcache-restore');});
    window.addEventListener('resize',()=>{reset('resize');layout();});
  }
  if(document.body)mount();else document.addEventListener('DOMContentLoaded',mount,{once:true});
})();
