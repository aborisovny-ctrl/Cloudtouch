// ==UserScript==
// @name         Cloud Touch — WoW Forever
// @namespace    local.cloudtouch.forever
// @version      1.1.244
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
  // Defer the native left down only for a position-matched WoW touch.
  // A drag restores the buffered left down before further movement; a long
  // stationary release replaces both left events with a single right pulse.
  function createWowHoldBridge(clock,eligible,log,schedule=setTimeout,unschedule=clearTimeout,holdMs=()=>450,holdTravel=()=>12,progress=()=>{},rightOffset=()=>[0,0]){
    const MIN_HOLD=450,MAX_HOLD=5000,TRAVEL=12,RELEASE_WINDOW=300,CLICK_MS=100,HOLD_STABLE_MS=350;
    let g=null,pending=null,leftDrag=null,strictTailUntil=-Infinity;const travel=()=>Math.max(8,Math.min(20,Number(holdTravel())||TRAVEL));
    function releaseRight(reason){
      const p=pending;if(!p)return;pending=null;unschedule(p.timer);
      let up=false;const elapsed=Math.max(0,clock()-p.at);
      try{stampRightPacket(p.up,Math.max(.001,elapsed)+p.lag);p.send(p.up);up=true;}
      catch(_){try{p.send(p.up);up=true;}catch(_){}}
      p.report?.(up?'Click sent':'Release failed');
      log('direct-right-click',p.x,p.y,{downAccepted:true,upAccepted:up,replacedNativeLeft:true,pulseMs:Math.round(elapsed),releaseReason:reason,freshTimestamps:true});
    }
    function clearGesture(reason,restore=false){
      const h=g;g=null;if(!h)return;progress();
      if(h.timer!==null)unschedule(h.timer);
      if(!h.blocked&&!h.clicked)h.report?.(reason==='drag'?'Drag canceled':reason.includes('timeout')?'Timed out':'Click canceled');
      if(h.down){
        let restored=false;
        if(restore&&!h.oneTap)try{h.send(h.down);restored=true;if(h.earlyUp)h.send(h.earlyUp);}catch(_){}
        log(restore?'native-left-restored':'native-left-discarded',h.x,h.y,{reason,restored});
      }
    }
    function releaseLeftDrag(reason){const d=leftDrag;if(!d)return;leftDrag=null;unschedule(d.timer);let sent=false;try{stampRightPacket(d.up,Math.max(0,clock()-d.upAt));d.send(d.up);sent=true;}catch(_){try{d.send(d.up);sent=true;}catch(_){}}log('native-left-drag-end',d.x,d.y,{reason,upAccepted:sent});}
    // Explicit Use/Equip gestures never fall back to a left click. Keep a
    // canceled gesture alive until release so a delayed native pair is swallowed.
    function blockStrict(reason){
      if(!g?.oneTap||g.blocked)return;
      g.blocked=true;progress();
      g.report?.(reason==='drag'?'Drag canceled':'Click canceled');
    }
    function cancel(newTouch=false){
      if(g?.oneTap)strictTailUntil=clock()+RELEASE_WINDOW;
      clearGesture('cancel');releaseRight('cancel');releaseLeftDrag('cancel');
      if(newTouch)strictTailUntil=-Infinity;
    }
    function drag(){const h=g;if(h?.oneTap)return;if(!h?.down||!h.earlyUp||h.released!==null){clearGesture('drag',true);return;}
      // If the client already produced a full click pair, restore the down now,
      // but keep its up until the actual finger release so the drag stays held.
      g=null;progress();unschedule(h.timer);h.report?.('Drag canceled');try{h.send(h.down);}catch(_){return;}
      leftDrag={id:h.id,dc:h.dc,send:h.send,up:h.earlyUp,upAt:h.earlyUpAt,x:h.x,y:h.y,timer:null};
      leftDrag.timer=schedule(()=>releaseLeftDrag('timeout'),30000);log('native-left-drag-start',h.x,h.y,{});
    }
    function protectCamera(x,y){return !!g&&g.released===null&&eligible()&&clock()-g.at>=HOLD_STABLE_MS&&Math.hypot(x-g.x,y-g.y)<=travel();}
    function begin(id,x,y,bounds,oneTap=false,report=null){
      cancel(true);if(!eligible()||!bounds||![x,y,bounds.left,bounds.top,bounds.width,bounds.height].every(Number.isFinite)||bounds.width<=0||bounds.height<=0)return;
      g={id,x,y,oneTap,report,lastX:x,lastY:y,at:clock(),bounds:{left:bounds.left,top:bounds.top,width:bounds.width,height:bounds.height},dc:null,position:false,down:null,send:null,released:null,timer:null};
      if(!oneTap)progress(x,y,Math.max(450,Math.min(1000,Number(holdMs())||MIN_HOLD)));
      const h=g;if(!oneTap)h.timer=schedule(()=>{if(g===h)clearGesture('hold-timeout',false);},MAX_HOLD+RELEASE_WINDOW);
    }
    function move(id,x,y){if(!g||g.id!==id)return;if(g.oneTap)return;if(!Number.isFinite(x)||!Number.isFinite(y)){cancel();return;}if(Math.hypot(x-g.x,y-g.y)>travel())drag();else{g.lastX=x;g.lastY=y;}}
    function end(id,x,y,normal=true){
      if(leftDrag?.id===id){releaseLeftDrag(normal?'touchend':'cancel');return;}
      if(!g||g.id!==id||g.released!==null)return;move(id,x,y);if(leftDrag?.id===id){releaseLeftDrag(normal?'touchend':'cancel');return;}if(!g)return;
      const age=clock()-g.at;
      if(!normal||!eligible()){cancel();return;}
      if(g.oneTap&&(g.blocked||g.clicked)){
        strictTailUntil=clock()+RELEASE_WINDOW;
        const h=g;g=null;unschedule(h.timer);return;
      }
      if(!g.oneTap&&(age<Math.max(450,Math.min(1000,Number(holdMs())||MIN_HOLD))||age>MAX_HOLD)){clearGesture('ordinary-release',true);return;}
      progress();g.released=clock();const h=g;unschedule(h.timer);h.timer=schedule(()=>{if(g===h)clearGesture('release-window-timeout',false);},RELEASE_WINDOW+1);log('direct-hold-ready',g.x,g.y,{durationMs:Math.round(age)});
      if(h.earlyUp&&(!h.oneTap||h.position&&h.down)){const up=h.earlyUp,lag=Math.max(0,clock()-h.earlyUpAt);h.earlyUp=null;if(!finishRight(h,up,h.send,lag)&&!h.oneTap){try{h.send(up);}catch(_){}}}
    }
    // Returns true only when the caller must suppress the native send.
    function observe(dc,frame,data,send){
      if(leftDrag&&leftDrag.dc===dc&&frame?.button===1&&frame.kind==='mouse-up'){const bytes=ArrayBuffer.isView(data)?new Uint8Array(data.buffer,data.byteOffset,data.byteLength):new Uint8Array(data);leftDrag.up=bytes.slice();leftDrag.upAt=clock();leftDrag.send=send;return true;}
      const now=clock();
      if(!g)return now<=strictTailUntil&&(frame?.kind==='mouse-absolute'||(frame?.button===1&&(frame.kind==='mouse-down'||frame.kind==='mouse-up')));
      if(g.oneTap){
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
      if(!eligible()){cancel();return false;}
      if(now-g.at>MAX_HOLD+RELEASE_WINDOW||(g.released!==null&&now-g.released>RELEASE_WINDOW)){clearGesture('stale-release',frame?.kind==='mouse-up'&&frame.button===1&&g.dc===dc);return false;}
      if(frame?.kind==='gamepad-state')return false;
      if(g.dc&&g.dc!==dc){if(frame?.kind?.startsWith('mouse-'))clearGesture('different-channel',true);return false;}
      if(!frame||!frame.kind.startsWith('mouse-')){
        if(g.down&&g.dc===dc&&frame?.kind!=='gamepad-state')clearGesture('unrecognized-frame',true);
        return false;
      }
      if(frame.kind==='mouse-absolute'){
        const b=g.bounds,px=b.left+frame.xy[0]*b.width/100,py=b.top+frame.xy[1]*b.height/100;
        if(!Number.isFinite(px)||!Number.isFinite(py)||Math.min(Math.hypot(px-g.x,py-g.y),Math.hypot(px-g.lastX,py-g.lastY))>Math.max(12,Math.min(22,Math.min(b.width,b.height)*.045))){drag();return false;}
        g.dc=dc;g.position=true;return false;
      }
      if(frame.button!==1){clearGesture('other-button',true);return false;}
      if(frame.kind==='mouse-down'){
        // Safari/GFN can emit the native click at touch-start, during a hold, or after touchend.
        // A short release or drag restores the buffered left down; a qualified hold replaces it.
        if(!g.position||g.down){clearGesture('ordinary-down',true);return false;}
        const bytes=ArrayBuffer.isView(data)?new Uint8Array(data.buffer,data.byteOffset,data.byteLength):new Uint8Array(data);
        g.dc=dc;g.down=bytes.slice();g.send=send;
        log('native-left-buffered',g.x,g.y,{elapsedMs:Math.round(now-g.at)});
        return true;
      }
      if(frame.kind!=='mouse-up')return false;
      const h=g;
      if(!h.down||!h.position||h.dc!==dc||pending){clearGesture('unqualified-release',true);return false;}
      // A native click pair may finish before touchend. Preserve the pair until
      // actual release determines whether this was a tap or a stationary hold.
      if(h.released===null){if(!h.earlyUp){const bytes=ArrayBuffer.isView(data)?new Uint8Array(data.buffer,data.byteOffset,data.byteLength):new Uint8Array(data);h.earlyUp=bytes.slice();h.earlyUpAt=now;}return true;}
      return finishRight(h,data,send,0);
    }
    function finishRight(h,data,send,lag){
      const pair=makeRightClickPair(data);if(!pair){if(h.oneTap){blockStrict('invalid-template');return true;}clearGesture('invalid-template',true);return false;}
      const at=clock();
      // Prepare both frames before changing native input state. Only ordinary
      // holds may restore native left input when the right down fails.
      try{send(stampRightPacket(pair[0],lag));}
      catch(_){if(h.oneTap){blockStrict('right-down-failed');return true;}clearGesture('right-down-failed',true);return false;}
      if(h.oneTap){h.clicked=true;if(h.released!==null){g=null;unschedule(h.timer);strictTailUntil=clock()+RELEASE_WINDOW;}}else{g=null;unschedule(h.timer);}
      pending={report:h.report,up:pair[1],send,at,lag,x:h.x,y:h.y,timer:null};
      log('direct-right-down',h.x,h.y,{downAccepted:true,targetPulseMs:CLICK_MS,replacedNativeLeft:true});
      pending.timer=schedule(()=>releaseRight('timer'),CLICK_MS);
      return true;
    }
    return {begin,move,end,cancel,drag,observe,protectCamera};
  }
  // Track only locally created channels needed by inventory holds.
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
  const version='1.1.244';
  const key='cloudtouch-wow-only-v1';
  const defaults = {screenTurnGain:1.65,thumbX:0,thumbY:0,thumbScale:.96,ctUtilities:true,size:1,opacity:.55,axisMode:'snapshot',positions:{},appearance:{},cameraMode:'screen',cameraOrigin:'floating',moveOrigin:'floating',sensitivity:2.2,swipeGain:2.2,swipeStop:35,swipeJitter:.7,deadzone:.06,curve:'linear',moveCurve:'linear',moveTravel:.34,invertX:false,invertY:false,isolateSticks:true,adaptiveCamera:true,lightweight:false,autoRunButton:true,leftHanded:false,fadeControls:false,verticalRatio:.8,wowSwipeThreshold:4,wowHoldMs:450,wowHoldEnabled:true,rightOffsetX:0,rightOffsetY:0,rightClickMarker:false,wowTargetControls:false,wowAbilityModifiers:false,wowModifierToggle:false,wowHoldTravel:12,wowMouseSlop:8,wowMoveSize:1,wowJumpSize:1,wowSteerRun:true,wowPrecision:true,wowHorizontalAssist:true,wowStrictCamera:false,wowInteract:true,wowInteractBinding:"2",wowLayoutPreset:"original",ctBar:true,ctNative:true,thumbDirect:true,zoneLayout:{},thumbKeys:{},thumbOff:{},thumbGuide:false,controlScales:{}};
  const phone={thumbScale:.96,thumbX:0,thumbY:0};
  const settings={...defaults,...phone};
  try{
    const saved=JSON.parse(localStorage.getItem(key)||'null');
    const data=saved||JSON.parse(localStorage.getItem('wow-touch-settings-v7')||'{}');
    for(const k of Object.keys(defaults)){
      if(data[k]!==undefined&&(saved||!['cameraMode','wowHoldMs','wowSteerRun','wowHoldEnabled','thumbScale','thumbGuide'].includes(k)))settings[k]=data[k];
    }
  }catch{}
  settings.ctBar=settings.ctNative=true;
  sanitizePositions(settings);
  for(const [id,pos] of Object.entries({move:[11,78],jump:[94,77],interact:[94,59],ctesc:[5,40]})){
    settings.positions[id]??=pos;
    settings.controlScales[id]??=id==='move'?1.1:1;
  }

  const profiles=['wow'];

  let profile='wow', extras=false, menuMode=false, compactBar=true, contextMode='gameplay', menuNavMode='dialogue';
  const isWowProfile=p=>p==='wow';
  const isWoW=()=>isWowProfile(profile);
  const isCyber=()=>false;
  let sprintTimer=null,wowUiMode=false;

  function sanitizePositions(next){if(!next.controlScales||typeof next.controlScales!=='object'||Array.isArray(next.controlScales))next.controlScales={};else next.controlScales=Object.fromEntries(Object.entries(next.controlScales).filter(([id,v])=>typeof v==='number'&&Number.isFinite(v)&&v>=.6&&v<=1.6));next.opacity=typeof next.opacity==='number'&&Number.isFinite(next.opacity)?Math.max(.2,Math.min(1,next.opacity)):.55;next.size=typeof next.size==='number'&&Number.isFinite(next.size)?Math.max(.65,Math.min(1.4,next.size)):1;if(!next.positions||typeof next.positions!=='object'||Array.isArray(next.positions))next.positions={};else next.positions=Object.fromEntries(Object.entries(next.positions).filter(([id,v])=>Array.isArray(v)&&v.length===2&&v.every(Number.isFinite)));return next;}
  const save=()=>{try{localStorage.setItem(key,JSON.stringify(settings));}catch{}};

  save();
  window.addEventListener('pagehide',save);
  let buttons = Array.from({length:17}, () => ({pressed:false,touched:false,value:0}));
  let axes = [0,0,0,0];
  let stamp = performance.now(), enabled = false, installed = false, edit = false, visible = false;
  let slot = 0, root, hud, status, panel, modeButton;
  let fadeDeadline=0;let autoRunning=false, autoNode, layoutStatus, fadeTimer;
  const wowNativeUi=()=>isWoW()&&wowUiMode;
  const canControl=()=>!document.hidden&&!nativeSurfaceMode()&&((enabled&&visible&&(!panel||panel.hidden)));
  const fixedProfile=()=>isWoW()||isCyber();

  function latestChangedTouch(ev,id){const ts=ev.changedTouches||[];for(let i=ts.length-1;i>=0;i--)if(ts[i]&&ts[i].identifier===id)return ts[i];return null;}
  function latestPointerSample(ev){let samples=[];try{samples=ev.getCoalescedEvents?.()||[];}catch(_){}let latest=ev;for(const sample of samples)if(sample&&sample.pointerId===ev.pointerId&&Number.isFinite(sample.timeStamp)&&Number.isFinite(sample.clientX)&&Number.isFinite(sample.clientY)&&(!Number.isFinite(latest.timeStamp)||sample.timeStamp>latest.timeStamp))latest=sample;return {sample:latest,count:samples.length,used:latest!==ev};}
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
  const modifierOwners=new Map(),pendingChordReleases=new Set(),latchedModifiers=new Map();
  function unlatchModifier(id){const q=latchedModifiers.get(id);if(!q)return;latchedModifiers.delete(id);for(const i of q.list)holdModifier(i,q.owner,false);q.e.classList.remove('held');q.e.setAttribute('aria-pressed','false');}
  function toggleModifier(id,list,e){if(latchedModifiers.has(id)){unlatchModifier(id);return;}const owner={};latchedModifiers.set(id,{list,owner,e});for(const i of list)holdModifier(i,owner,true);e.classList.add('held');e.setAttribute('aria-pressed','true');}
  function releaseShortcut(list,owner,started,normal){const finish=()=>{for(const i of list.slice().reverse())holdModifier(i,owner,false);};const delay=normal?Math.max(0,wowNum('minimumTapMs',0,0,120)-(performance.now()-started)):0;if(!delay){finish();return;}const timer=setTimeout(()=>{pendingChordReleases.delete(timer);finish();},delay);pendingChordReleases.add(timer);}
  function holdModifier(i,owner,on){let set=modifierOwners.get(i);if(!set){set=new Set();modifierOwners.set(i,set);}if(on)set.add(owner);else set.delete(owner);btn(i,set.size?1:0);if(!set.size)modifierOwners.delete(i);}

  let closeUtilities=()=>{},syncUtilities=()=>{};
  let rightMode=false,tradeOffer=false,useButton,useResult,resultTimer,useSession=0,openPanel='',cancelZoneDrag=()=>{};
  const itemContext=()=>openPanel==='B'||openPanel==='T';
  function feedback(msg){
    if(!useResult)return;
    clearTimeout(resultTimer);useResult.textContent=msg;useResult.hidden=!msg;
    if(msg)resultTimer=setTimeout(()=>{useResult.hidden=true;},1400);
  }
  function armUse(on){
    useSession++;rightMode=on;feedback('');
    if(useButton){
      useButton.textContent=on?'Right-click ON ×':'Use / Equip';
      useButton.setAttribute('aria-pressed',String(on));
    }
  }
  function inventoryTap(t,b){
    const item=itemContext(),strict=item&&rightMode,session=useSession;
    if(strict)markRightTouch(t.clientX,t.clientY);
    wowHoldBridge.begin(t.identifier,t.clientX,t.clientY,b,strict,item?(msg)=>{
      if(session===useSession&&itemContext()&&(strict||msg==='Click sent'||msg==='Release failed'))feedback(msg);
    }:null);
  }
  // The remote stream has no observable merchant-window API. Offer this
  // control after the user's Interact action without assuming a vendor opened.
  function offerTradeUse(){if(!openPanel){tradeOffer=true;syncUtilities();}}
  function switchPanel(key){
    armUse(false);
    openPanel=key;tradeOffer=false;
    if(itemContext()){
      for(const id of ['jump','interact']){
        const held=nodes.get(id)?.dataset.hold;
        if(held!=null)active.get(Number(held))?.();
      }
    }
    wowHoldBridge.cancel();clearScreenGesture();
    if(hud)layout();
  }
  // Follow physical bag shortcuts without counting our own synthetic key presses twice.
  window.addEventListener('keydown',ev=>{
    if(!ev.isTrusted||ev.repeat||ev.isComposing||ev.altKey||ev.ctrlKey||ev.metaKey||ev.shiftKey||edit||!canControl())return;
    if(ev.target?.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(ev.target?.tagName))return;
    if(ev.code==='KeyB')switchPanel(openPanel==='B'?'':'B');
    else if(ev.code==='Escape'&&(itemContext()||tradeOffer))switchPanel('');
  },true);
  function inventoryBlocked(id){
    return itemContext()&&!edit&&(id==='jump'||id==='interact'||id==='look'||slotIDs.includes(id));
  }
  function reset(reason='manual'){armUse(false);closeUtilities();cancelZoneDrag();if((openPanel||tradeOffer)&&['settings','disconnect','manual'].includes(reason))switchPanel('');for(const up of [...keyOwners.values()])up(); for(const id of latchedModifiers.keys())unlatchModifier(id);for(const timer of pendingChordReleases)clearTimeout(timer);pendingChordReleases.clear();for(const i of pendingDigitalReleases.keys())cancelDigitalRelease(i);wowHoldBridge.cancel();clearWowGuard();   clearTimeout(sprintTimer);sprintTimer=null;clearScreenGesture(); stopAuto(); for(const release of active.values()) release(); active.clear(); modifierOwners.clear();  axes.fill(0); for(let i=0;i<17;i++)btn(i,0); change(); }
  function stopAuto(){if(!autoRunning)return;nodes.get('move')?.classList?.remove('run-locked');autoRunning=false;axes[0]=axes[1]=0;change();if(autoNode){autoNode.classList.remove('held');setIcon(autoNode,'run','Auto-run');}}
  function toggleAuto(){if(!canControl()||edit||!visible)return;if(autoRunning){stopAuto();return;} // stop any held movement, not camera or jump
    for(const [k,release] of active){if(release.isMove)release();}
    autoRunning=true;axes[0]=0;axes[1]=-1;change();if(autoNode){autoNode.classList.add('held');setIcon(autoNode,'stop','Stop running');}}
  function announce(type){try {window.dispatchEvent(new GamepadEvent(type,{gamepad:pad}));} catch (_) {const e=new Event(type); Object.defineProperty(e,'gamepad',{value:pad}); window.dispatchEvent(e);} }
  function toggle(on){ if (!installed || enabled===on) return; reset(on?'connect':'disconnect'); enabled=on; if(on){let real=[];try{real=Array.from(native()||[]);}catch(_){} slot=real.findIndex(x=>!x);if(slot<0)slot=real.length;} announce(on?'gamepadconnected':'gamepaddisconnected'); update(); }
  const fadingEnabled=()=>isWoW()?settings.fadeControls:isCyber()&&settings.cpFadeExtras;
  function wake(){if(!hud||!fadingEnabled())return;hud.classList.remove('idle');fadeDeadline=performance.now()+1800;if(fadeTimer)return;fadeTimer=setTimeout(function fade(){fadeTimer=null;const remaining=fadeDeadline-performance.now();if(remaining>0||active.size||autoRunning){fadeTimer=setTimeout(fade,Math.max(100,remaining>0?remaining:500));return;}hud.classList.add('idle');},1800);}

  function update(){if(status)status.textContent=!installed?'Controller unavailable':enabled?'Connected':'Disconnected';}
  window.addEventListener('orientationchange',reset);window.addEventListener('blur',reset);window.addEventListener('pagehide',reset);document.addEventListener('visibilitychange',()=>{if(document.hidden)reset('hidden');});
  function make(tag,cls,txt){const e=document.createElement(tag);if(cls)e.className=cls;if(txt!==undefined)e.textContent=txt;return e;}
  function action(txt,fn){const e=make('button','menu',txt);e.type='button';e.addEventListener('click',fn);return e;}
  // Original action bar is never duplicated. Only actual overlay controls intercept taps.
  const common=[['move','stick','Movement',11,79,88],['look','stick','Camera',63,53,80]];
  const wow=[['move','stick','Movement',11,79,88],['look','stick','Camera',80,55,88],['jump',0,'Jump',76,76,44],['interact','interact','Interact',88,65,46,'interact'],['autorun','auto','Auto-run',20,65,32]];

  const slotIDs=Array.from({length:12},(_,i)=>'ctslot'+i);
  const keysAllowed='1234567890-=ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  function slotKey(i){const k=settings.ctKeys?.[i];return typeof k==='string'&&k.length===1&&keysAllowed.includes(k)?k:keysAllowed[i];}
  // Original line art. Shapes, colors and names are local presets, not spell data.
  const warrior=[
    ["Heroic Strike","#ffd08a","M4 25 10 19 13 22 7 29 3 29ZM6 13Q10 20 20 25L17 27 4 15ZM10 16Q20 4 30 2Q28 12 17 21M14 18 26 6M2 10Q9 3 18 3M3 6 7 4M21 20Q27 16 30 10"],
    ["Charge","#b5dcff","M2 10 9 11M1 15 8 16M3 21H9M5 27 12 24M10 18Q9 8 20 7L15 3Q26 2 29 11L24 10 27 14 30 16 26 17 25 24 22 21 21 17 16 15Q19 22 13 27L10 26 14 21ZM13 12Q21 9 25 11M23 25 27 28"],
    ["Rend","#ff9687","M15 3Q5 10 3 22L8 17Q8 13 15 3ZM23 2Q10 13 8 29L15 20Q15 15 23 2ZM30 6Q21 12 18 23L24 18ZM25 20Q17 30 25 30Q32 29 25 20Z"],
    ["Thunder Clap","#8fddff","M4 4 10 6 11 12 15 14 9 17 3 11 7 11ZM28 4 22 6 21 12 17 14 23 17 29 11 25 11ZM16 2V8M15 13 10 23 16 20 14 30 22 17 17 19 19 13M7 18Q-4 23 11 26M25 18Q36 23 21 26M4 28 9 29M23 29 28 28"],
    ["Battle Shout","#ffce7e","M3 27 8 20 5 17 6 14 3 11 7 10 5 7Q12 0 20 6L18 10 22 13 18 14 14 13Q9 14 12 19L18 17 19 21Q17 24 13 24L15 29M9 8 16 10 13 11ZM7 15 9 18M22 8 27 4M24 13 30 12M23 18 30 21M20 23 25 28"],
    ["Hamstring","#e4b7ff","M8 2 19 4 16 11 20 16Q17 19 18 22L26 24 28 28 9 29 8 23 11 19Q7 16 8 10ZM9 8 17 10M17 21 10 23M2 25Q7 17 15 13L12 17 30 7Q26 14 18 18M23 5 21 10M26 17 30 18"],
    ["Overpower","#ffdb83","M6 22 3 15Q2 9 9 10Q9 5 15 7Q17 2 23 6L24 10Q31 10 25 19L19 23 17 29 5 26ZM5 14 14 12Q20 14 14 17L11 18 13 21M9 10 8 13M15 7 14 12M24 10 21 15 24 17M6 22 18 26M2 7 5 8M10 2 12 4M28 5 30 3"],
    ["Execute","#ffab8a","M3 28Q13 17 22 5L25 7 6 30ZM19 9Q14 8 12 4L6 11Q10 11 14 15M21 12Q25 16 30 8Q31 22 16 27L18 21 15 19M21 22Q26 19 27 16M3 4 7 5M3 17 6 15"],
    ["Shield Bash","#a4cbff","M4 10Q11 9 16 5Q20 8 27 9Q27 22 15 29Q6 24 4 10ZM8 12 16 9 23 12Q22 20 15 25Q9 20 8 12ZM12 15 16 12 19 16 15 20ZM2 3 7 7 8 2 11 5M27 4 30 2M27 19 30 18"],
    ["Sunder Armor","#ffa573","M12 4Q16 10 21 4L28 7Q23 13 29 16L24 20 25 26 17 29M12 4 5 7Q10 13 3 16L8 20 7 26 12 28M20 3 11 17 17 15 12 29 23 12 17 13ZM5 8 10 10M7 20 11 21M21 22 24 20"],
    ["Cleave","#9affd3","M2 20Q16 12 13 3Q26 9 2 20ZM4 27Q24 14 22 4Q33 16 4 27ZM15 29Q26 22 30 14Q30 24 15 29ZM3 10 7 14M5 5 10 10"],
    ["Mortal Strike","#ffe1c6","M6 18Q2 5 15 4Q29 3 25 16L21 20 20 26 11 26 11 22ZM9 12 14 15Q9 20 9 12ZM23 11 18 15Q23 19 23 11ZM14 21 16 18 17 21M14 24V26M17 24V26M2 29 9 22M23 7 28 3 30 3 29 7 26 10M3 22 9 29"]
  ];
  function spellOutline([,color,d]){
    return '<svg class="spell-outline" aria-hidden="true" viewBox="0 0 32 32" fill="none" stroke="'+color+'" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><path d="'+d+'"/></svg>';
  }
  function artIndex(i){const a=settings.ctArt?.[i];return Number.isInteger(a)&&warrior[a]?a:i;}
  function slotName(i){const v=settings.ctNames?.[i];return typeof v==='string'&&v.trim()?Array.from(v.trim()).slice(0,16).join(''):warrior[artIndex(i)][0];}
  function reflowSkills(target){
    for(const id of slotIDs){delete target.positions[id];delete target.controlScales[id];}
  }
  function activeSlots(){
    const raw=Array.isArray(settings.ctOrder)?settings.ctOrder:[];
    return [...new Set([...raw,...slotIDs.map((_,i)=>i)])].filter(i=>Number.isInteger(i)&&i>=0&&i<12&&!settings.ctHidden?.[i]);
  }
  function drawAbility(e,i){
    const art=artIndex(i);
    e.classList.add('ct-painted');
    e.innerHTML=spellOutline(warrior[art]);
    e.setAttribute('aria-label',slotName(i));
  }
  function padLabel(i){return ['LT','RT','L+R'][Math.floor(i/4)]+'↑→↓←'[i%4];}
  function slotLabel(i){return settings.ctPad?padLabel(i):slotKey(i);}
  function actionBox(i,w,h){
    const ids=activeSlots(),n=ids.length,j=ids.indexOf(i);
    const maxSize=51*wowNum('ctSize',1,.75,1.25);
    if(j<0)return {x:75,y:66,size:0};
    if(settings.ctCols===2){
      // Pull the middle row inward and reserve the bottom fifth for the game menu.
      const cols=n>9?4:n>4?3:Math.min(n,2),rows=Math.ceil(n/cols);
      const pitch=Math.min(maxSize,w*.245/cols,h*.506/rows);
      const row=Math.floor(j/cols),count=Math.min(cols,n-row*cols);
      const offset=rows===3 && row===1 ? Math.min(.30,w*.262/pitch-cols) : 0;
      return {x:89.4-(count-.5-j%cols+offset)*pitch*100/w,
        y:80-(rows-.5-row)*pitch*100/h,size:pitch-3};
    }
    if(![3,4,6].includes(settings.ctCols)){
      const inner=n===12?3:n>=10?2:n>=7?1:0,outer=n-inner;
      const radius=n===1?0:Math.max(.5/Math.sin(Math.PI/outer),inner===3?1.6:inner===2?1.53:inner===1?1.02:0);
      const d=Math.min(maxSize,w*.214/(2*radius+1),h*.445/(2*radius+1));
      const r=j<outer?radius:inner===3?.58:inner===2?.5:0;
      const a=j<outer?2*Math.PI*j/outer:2*Math.PI*(j-outer)/inner+Math.PI/2;
      return {x:78+100*d*r*Math.sin(a)/w,y:61-100*d*r*Math.cos(a)/h,size:d-4};
    }
    const cols=Math.min(settings.ctCols,n),rows=Math.ceil(n/cols);
    const d=Math.min(maxSize,w*.21/cols,h*.43/rows);
    return {x:89-(cols-.5-j%cols)*d*100/w,y:84-(rows-.5-Math.floor(j/cols))*d*100/h,size:d-4};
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
    const target=(!focus||focus===root||focus===document.body)?(Array.from(document.querySelectorAll('video')).find(v=>v.clientWidth>=innerWidth*.45&&!v.paused)||document.body):focus;
    if(!target||target.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)||!window.KeyboardEvent||keyOwners.has(key))return ()=>{};
    let timer;
    const up=()=>{if(keyOwners.get(key)!==up)return;clearTimeout(timer);keyOwners.delete(key);emitKey(target,key,'keyup');};
    keyOwners.set(key,up);emitKey(target,key,'keydown');
    if(key==='Escape'&&(openPanel||tradeOffer))switchPanel('');
    return pulse=>{if(pulse)timer=setTimeout(up,85);else up();};
  }
  function actionPress(i){
    if(!settings.ctPad)return keyPress(i===-1?'Escape':slotKey(i));
    const list=i===-1?[9]:[...(i<4?[6]:i<8?[7]:[6,7]),spokeButtons[i%4]];
    if(list.some(k=>buttons[k].pressed)||[6,7].some(k=>buttons[k].pressed))return ()=>{};
    const owner={};for(const k of list)holdModifier(k,owner,true);
    return pulse=>{
      const finish=()=>{for(const k of list.slice().reverse())holdModifier(k,owner,false);};
      if(!pulse)return finish();
      const timer=setTimeout(()=>{pendingChordReleases.delete(timer);finish();},95);pendingChordReleases.add(timer);
    };
  }
  function paintAction(e,id){
    const i=slotIDs.indexOf(id);
    if(i<0&&id!=='ctesc')return;
    e.classList.add('ct-action');
    if(i>=0)drawAbility(e,i);
    else{
      e.classList.add('ct-painted');
      e.classList.add('ct-back');
      e.innerHTML=spellOutline(['','#f5f5f2','M6 27V14a10 10 0 0 1 20 0v13M11 29V15Q11 13 13 12L21 8V26ZM14 20v.35']);
      e.setAttribute('aria-label',settings.ctPad?'Menu':'Escape');
    }
  }

  wow.push(['ctesc','act','Escape',5,40,42,'grid'],...slotIDs.map((id,i)=>[id,'act','Action '+(i+1),75,75,42,'grid']));
  const configs={wow};let config;

  function resetIndividualLayout(id){if(!config.some(c=>c[0]===id))return false;delete settings.positions[id];if(settings.controlScales&&typeof settings.controlScales==='object')delete settings.controlScales[id];return true;}
  const oldWarriorPositions={autorun:[56,88,22,74],ctesc:[6,12,5,40],jump:[94,84,94,77],interact:[94,65,94,59]};
  function displayPosition(id,x,y){
    let p=settings.positions[id]||[x,y];
    // Upgrade just the previous preset defaults. Keep individually dragged controls.
    if(profile==='wow'&&settings.ctBar&&!menuMode){
      const old=oldWarriorPositions[id];
      if(old&&old[0]===p[0]&&old[1]===p[1])p=old.slice(2);
      if(id==="ctesc"&&p[0]===5&&p[1]===40)p=[5,46];
      if(id==="jump"&&p[0]===94&&p[1]===77)p=settings.ctNative?[94,59]:[94,72];
      if(id==="interact"&&p[0]===94&&p[1]===59)p=settings.ctNative?[94,44]:[94,54];
    }return isWoW()&&settings.leftHanded?[100-p[0],p[1]]:p;}
  function setIndividualPosition(id,x,y){if(!config.some(c=>c[0]===id)||![x,y].every(Number.isFinite)||x<3||x>97||y<6||y>94)return false;settings.positions={...settings.positions,[id]:[isWoW()&&settings.leftHanded?100-x:x,y]};return true;}
  function setIndividualScale(id,n){if(!config.some(c=>c[0]===id)||typeof n!=='number'||!Number.isFinite(n)||n<.6||n>1.6)return false;settings.controlScales={...settings.controlScales,[id]:n};return true;}
  function controlScale(id){const n=settings.controlScales?.[id];return typeof n==='number'&&Number.isFinite(n)?Math.max(.6,Math.min(1.6,n)):1;}
  function activeConfig(){return menuMode?[]:wow.filter(c=>['move','look','jump','interact','ctesc'].includes(c[0]));}

  function nativeSurfaceMode(){return !visible||menuMode||contextMode==='loot'||wowNativeUi();}
  const allConfig=activeConfig();
  config=activeConfig();
  const nodes=new Map();
  const icons={
    jump:'<path d="M4 19h16M12 16V4m-5 5 5-5 5 5"/>',
    run:'<circle cx="15" cy="4" r="2"/><path d="m7 11 5-4 4 4 4 1M12 8l-3 6 5 3 2 5M9 14l-5 4H2"/>',
    stop:'<rect x="6" y="6" width="12" height="12" rx="1" fill="currentColor"/>',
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
  function driveControlSize(id,base,w,h){
    // A larger graphic does not alter the separately calibrated steering travel.
    if(id==='move')return Math.min(base*wowNum('cpDriveStickSize',2,1,2.5),h*(extras?.36:.40),w*.23,extras?Math.max(Math.min(base,h*.25),w*.24-h*.145-3):Infinity);
    return null;
  }
  const hudCenter=(dim,pos,size)=>Math.max(size/2,Math.min(dim-size/2,pos*dim/100));
  function fitCyberPair(id,size,pos,r){
    // Keep Studio's anchors. On narrow screens only trim the two secondary controls that can touch.
    const peerId=profile==='cyberdrive'&&['cd_reversecam','cd_resetcam','cd_scan'].includes(id)?'move':profile==='cyberpunk'&&id==='cp_menu'?'cp_scan':null;
    if(!peerId||menuMode||!r.width||!r.height)return size;
    const peer=config.find(row=>row[0]===peerId);
    const peerPos=settings.positions[peerId]||[peer[3],peer[4]];
    const peerSize=((profile==='cyberdrive'?driveControlSize(peerId,peer[5]*settings.size,r.width,r.height):null)??Math.min(peer[5]*settings.size,r.height*.145))*controlScale(peerId);
    const room=d=>Math.hypot(hudCenter(r.width,pos[0],d)-hudCenter(r.width,peerPos[0],peerSize),hudCenter(r.height,pos[1],d)-hudCenter(r.height,peerPos[1],peerSize))-(d+peerSize)/2;
    if(room(size)>=1)return size;
    let lo=size*.55,hi=size;
    if(room(lo)<1){if(profile!=='cyberdrive'||room(12)<1)return size;lo=12;}
    for(let i=0;i<9;i++){const mid=(lo+hi)/2;if(room(mid)>=1)lo=mid;else hi=mid;}
    return lo;
  }
  function combinedPedalBox(pos,r){const w=r.width,h=r.height,cw=Math.min(w,Math.min(76*settings.size,h*.18,w*.13)*wowNum('cpCombinedWidth',1,.75,1.25)*controlScale('cd_combined')),ch=Math.min(h,Math.min(h*.44,h*.36*wowNum('cpCombinedHeight',1,.75,1.20))*controlScale('cd_combined'));const desiredX=hudCenter(w,pos[0],cw),y=hudCenter(h,pos[1],ch);if(edit||!w||!h)return {width:cw,height:ch,x:desiredX,y};const obstacles=config.filter(c=>!['cd_combined','look'].includes(c[0])&&(!c[7]||extras)).map(c=>{const p=settings.positions[c[0]]||[c[3],c[4]],d=c[0]==='move'?driveControlSize('move',c[5]*settings.size,w,h)*controlScale('move'):fitCyberPair(c[0],Math.min(c[5]*settings.size,h*.145)*controlScale(c[0]),p,r);return {x:hudCenter(w,p[0],d),y:hudCenter(h,p[1],d),r:d/2};});const clear=x=>obstacles.every(o=>Math.abs(x-o.x)>=cw/2+o.r+3||Math.abs(y-o.y)>=ch/2+o.r+3);let x=desiredX;if(!clear(x)){let best=null;for(let i=Math.max(cw/2,w*.50);i<=w-cw/2;i+=1){if(clear(i)&&(best===null||Math.abs(i-desiredX)<Math.abs(best-desiredX)))best=i;}if(best!==null)x=best;}return {width:cw,height:ch,x,y};}
  function controlOverlaps(rows){const out=[];for(let i=0;i<rows.length;i++){const a=rows[i];if(a.hidden||![a.x,a.y,a.w,a.h].every(Number.isFinite)||a.w<=0||a.h<=0)continue;for(const b of rows.slice(i+1)){if(b.hidden||![b.x,b.y,b.w,b.h].every(Number.isFinite)||b.w<=0||b.h<=0)continue;if(Math.abs(a.x-b.x)<(a.w+b.w)/2&&Math.abs(a.y-b.y)<(a.h+b.h)/2)out.push([a.id,b.id]);}}return out;}
  let layoutWarning=null;
  function layout(){syncUtilities();hud.style.setProperty('--spell-alpha',String(wowNum('ctOpacity',72,20,100)/100));const r=hud.getBoundingClientRect();const geometry=[];const ids=new Set(config.map(a=>a[0]));for(const [id,e] of nodes)e.hidden=!ids.has(id);for(const [id,,,x,y,w,,extra] of config){const e=nodes.get(id);if(!e)continue;const idx=slotIDs.indexOf(id),cell=idx>=0&&r.width&&r.height?actionBox(idx,r.width,r.height):null;const pos=cell?displayPosition(id,cell.x,cell.y):displayPosition(id,x,y);paintAction(e,id);const themed=profile==='wow'&&settings.ctNative&&settings.ctBar&&!menuMode;e.classList.toggle('ct-quiet',!!themed&&['move','jump','interact','ctesc'].includes(id));e.classList.toggle('ct-edge',!!themed&&(id==='interact'||id==='jump'));if(id==='interact'||id==='jump')setIcon(e,themed?(id==='jump'?'ctWing':'ctSpark'):id,id==='jump'?'Jump':'Interact');const isStick=nodes.get(id).classList.contains('stick');if(id==='move'){const wheel=profile==='cyberdrive'&&!menuMode;e.classList.toggle('drive-wheel',wheel);const knob=e.querySelector('.knob');if(knob)setIcon(knob,wheel?'steeringwheel':'compass',wheel?'Steering wheel':'Movement');e.setAttribute('aria-label',wheel?'Steering wheel':'Movement');}const individual=isWoW()&&!menuMode?(id==='move'?wowNum('wowMoveSize',1,.65,1.5):id==='jump'?wowNum('wowJumpSize',1,.65,1.5):1):1;const driveSize=profile==='cyberdrive'&&!menuMode?driveControlSize(id,w*settings.size,r.width,r.height):null;const nominal=cell?.size??driveSize??Math.min(w*settings.size*individual,r.height*(menuMode?(isStick?.27:.16):(id==='move'||id==='look'?(profile==='witcher'&&id==='move'?.29:.25):.145)));const sz=fitCyberPair(id,Math.min(r.width||Infinity,r.height||Infinity,nominal*controlScale(id)),pos,r);const combined=id==='cd_combined',box=combined?combinedPedalBox(pos,r):null;const cw=box?.width??sz,ch=box?.height??sz;e.hidden=!!extra&&!extras&&!edit;const xp=box?box.x:r.width?hudCenter(r.width,pos[0],cw):0;const yp=box?box.y:r.height?hudCenter(r.height,pos[1],ch):0;e.style.left=r.width?xp+'px':pos[0]+'%';e.style.top=r.height?yp+'px':pos[1]+'%';e.style.width=cw+'px';e.style.height=ch+'px';const wheel=id==='move'&&profile==='cyberdrive'&&!menuMode;const quiet=isCyber()&&!menuMode&&(!!extra||['cd_horn','cd_radio','cd_camera','cd_view','cd_menu','cp_view','cp_menu'].includes(id));e.classList.toggle('secondary',quiet);e.style.opacity=wheel&&settings.cpWheelOpacity>0?wowNum('cpWheelOpacity',.4,.15,1):quiet&&settings.cpHudQuiet?Math.min(settings.opacity,.22):settings.opacity;e.style.setProperty('--normal-opacity',e.style.opacity);if(wheel)e.style.setProperty('--wheel-visual',wowNum('cpWheelVisualScale',1,.65,1));if(id==='look'){e.hidden=!['swipe','joystick'].includes(settings.cameraMode);e.classList.toggle('swipe',settings.cameraMode==='swipe');}if(id==='autorun')e.hidden=!settings.autoRunButton;if(id==='interact')e.hidden=!settings.wowInteract&&!edit;if(inventoryBlocked(id))e.hidden=true;if(isWoW()&&!menuMode)e.classList.toggle('round-wow',settings.wowLayoutPreset!=='original'&&['jump','interact','autorun'].includes(id));else e.classList.remove('round-wow');geometry.push({id,x:xp,y:yp,w:cw,h:ch,hidden:e.hidden});}if(layoutWarning){const pairs=controlOverlaps(geometry);layoutWarning.textContent=pairs.length?'Possible control overlap: '+pairs.slice(0,4).map(p=>p.join(' / ')).join(', '):'No bounding-box overlaps in this layout.';}}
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
    route.touch(ev);if(isWoW()&&(type==='touchend'||type==='touchcancel'))for(const t of Array.from(ev.changedTouches||[]))rememberEnd(t.clientX,t.clientY);ev.stopImmediatePropagation();
  },{capture:true,passive:false});
  const ownedStickPointers=new Set(), buttonRoutes=new Map(), ownedButtonPointers=new Map(), ownedButtonTouches=new Set();
  function buttonRoute(ev){for(const el of ev.composedPath())if(!el.hidden&&buttonRoutes.has(el))return buttonRoutes.get(el);return null;}
  for(const type of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture'])window.addEventListener(type,ev=>{if(!isWoW()&&profile!=='witcher'&&!isCyber()&&!ownedButtonPointers.has(ev.pointerId))return;if(type==='pointerdown'){ownedButtonPointers.delete(ev.pointerId);const route=buttonRoute(ev);if(route&&(canControl()||edit))ownedButtonPointers.set(ev.pointerId,route);}const route=ownedButtonPointers.get(ev.pointerId);if(!route)return;try{if(type==='pointerdown')route.down(ev);else if(type==='pointermove')route.move?.(ev);else route.end?.(ev);}finally{if(type==='pointerup'||type==='pointercancel'||type==='lostpointercapture'){ownedButtonPointers.delete(ev.pointerId);rememberEnd(ev.clientX,ev.clientY);}blockEvent(ev,'isolatedControlEvents');}},{capture:true,passive:false});
  for(const type of captureTypes)window.addEventListener(type,ev=>{if(!isWoW()&&profile!=='witcher'&&!isCyber()&&!ownedButtonTouches.size)return;const ts=Array.from(ev.changedTouches||[]);if(type==='touchstart'){for(const t of ts)ownedButtonTouches.delete(t.identifier);if(buttonRoute(ev)&&(canControl()||edit))for(const t of ts)ownedButtonTouches.add(t.identifier);}const own=ts.filter(t=>ownedButtonTouches.has(t.identifier));if(!own.length)return;if(type==='touchend'||type==='touchcancel')for(const t of own){ownedButtonTouches.delete(t.identifier);rememberEnd(t.clientX,t.clientY);}if((isWoW()||profile==='witcher')&&own.length!==ts.length)return;blockEvent(ev,'isolatedControlEvents');},{capture:true,passive:false});
  for(const type of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture']) window.addEventListener(type,ev=>{
    if(ev.pointerType!=='touch')return;
    const strict=strictCamera();
    if(type==='pointerdown')ownedStickPointers.delete(ev.pointerId);
    if(type==='pointerdown'&&strict&&settings.isolateSticks&&(canControl()||edit)&&stickRoute(ev))ownedStickPointers.add(ev.pointerId);
    if(ownedStickPointers.has(ev.pointerId)){if(type==='pointerup'||type==='pointercancel'||type==='lostpointercapture'){ownedStickPointers.delete(ev.pointerId);rememberEnd(ev.clientX,ev.clientY);}if(ev.cancelable)ev.preventDefault();ev.stopImmediatePropagation();return;}
    if(settings.isolateSticks&&(canControl()||edit)&&stickRoute(ev))ev.stopImmediatePropagation();
  },{capture:true,passive:false});
  // Observe native touches without delaying taps. Claim only drags over the visible stream.
  // Native start/end are intentionally delivered to the site to avoid stuck native touches.
  let screenTouches=new Map(), screenPointers=new Map(), screenGesture=null, buttonLook=null, screenTimer=null, screenDeadline=0, suppressClick=null;
  function clearScreenGesture(){if(screenGesture||buttonLook)stopScreen('reset');buttonLook=null;clearTimeout(screenTimer);screenTimer=null;screenTouches.clear();screenPointers.clear();screenGesture=null; suppressClick=null;axes[2]=axes[3]=0;change();}
  function screenActive(){return !openPanel&&!nativeSurfaceMode()&&contextMode!=='radial'&&enabled&&visible&&!edit&&!menuMode&&settings.cameraMode==='screen'&&panel&&panel.hidden&&!document.hidden;}
  function streamBounds(){let best=null,area=0;for(const el of document.querySelectorAll('video,canvas')){const r=el.getBoundingClientRect();const w=Math.min(innerWidth,r.right)-Math.max(0,r.left),h=Math.min(innerHeight,r.bottom)-Math.max(0,r.top);if(w<innerWidth*.45||h<innerHeight*.35||w*h<=area)continue;const s=getComputedStyle(el);if(s.display==='none'||s.visibility==='hidden')continue;area=w*h;best=r;}return best;}
  const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
  // Spatial adaptive filter: no asynchronous smoothing, drift, or queued steering.
  function driveSteering(raw,previous,dead,exponent,comp,adaptive,initialAssist=0,outerBoost=0){
    if(![raw,previous,dead,exponent,comp,initialAssist,outerBoost].every(Number.isFinite)||dead<0||dead>=1||exponent<=0)return {raw:0,output:0,filtered:false};const neutral=Math.abs(raw)<=dead,wasNeutral=Math.abs(previous)<=dead;
    const sameSide=Math.sign(raw)===Math.sign(previous);
    const jitter=.009-.006*Math.min(1,Math.abs(raw));
    const filtered=!!adaptive&&!neutral&&!wasNeutral&&sameSide&&Math.abs(raw)<1&&Math.abs(previous)<1&&Math.abs(raw-previous)<jitter;
    const accepted=neutral?0:filtered?previous:raw;
    const t=clamp((Math.abs(accepted)-dead)/(1-dead),0,1);
    // Blend linear and power curves, avoiding an excessively flat center.
    // Continuous initial-response assist: no discontinuous jump, neutral drift or change to full lock.
    const assist=clamp(initialAssist,0,.18)*Math.min(1,t/.04)*(1-t);
    const outer=clamp(outerBoost,0,.65)*t*t*(1-t);
    const shaped=clamp(.35*t+.65*Math.pow(t,exponent)+assist+outer,0,1);
    const output=t===0?0:Math.sign(accepted)*(comp+(1-comp)*shaped);
    const magnitude=Math.round(Math.abs(output)*10000)/10000;
    return {raw:accepted,output:magnitude?Math.sign(output)*magnitude:0,filtered};
  }
  const wowNum=(k,f,lo,hi)=>clamp(Number.isFinite(Number(settings[k]))?Number(settings[k]):f,lo,hi);
  const swipeThreshold=()=>profile==='witcher'?wowNum('wtThreshold',4,3,12):isWoW()?wowNum('wowSwipeThreshold',10,4,24):isCyber()?wowNum('cpThreshold',3,2,15):9;
  const interactIndex=()=>[1,2,3,4,5,10,11,12,13,14,15].includes(Number(settings.wowInteractBinding))?Number(settings.wowInteractBinding):2;
  // Faster intentional drags claim earlier; gentle movement retains the configured threshold.
  function claimThreshold(distance,elapsed){const base=swipeThreshold();return isWoW()&&settings.wowPrecision?Math.max(wowNum('wowMouseSlop',8,4,16),base*(distance/Math.max(8,elapsed)>.18?.65:1)):profile==='cyberpunk'&&settings.cpPrecision&&(buttons[6].pressed||buttons[7].pressed)?Math.min(base,2):base;}
  function cyberVector(dx,dy,dt){
    if(![dx,dy,dt].every(Number.isFinite))return [0,0];const mag=Math.hypot(dx,dy);if(!mag)return [0,0];
    const speed=mag/clamp(dt,8,80),gain=wowNum('swipeGain',2,.4,4);
    const aiming=profile==='cyberpunk'&&buttons[6].pressed,firing=profile==='cyberpunk'&&buttons[7].pressed;
    const scale=aiming?wowNum('cpAimScale',.45,.2,1):firing?.72:profile==='cyberpunk'?wowNum('cpHipGain',.85,.5,1.3):1;
    // Remove low-speed square-root boost; gradually introduce fast-turn boost.
    const boost=1+(wowNum('cpTurnBoost',1.2,.6,2.5)-1)*clamp(speed/.65,0,1);
    const strength=Math.tanh(speed*gain*scale*boost*.95);
    const hAssist=profile==='cyberpunk'&&settings.cpHorizontalAssist&&Math.abs(dx)>2.5*Math.abs(dy)?(.55+.45*Math.min(1,Math.abs(dy/dx)*2.5)):1;
    return [dx/mag*strength*(settings.invertX?-1:1),clamp(dy/mag*strength*wowNum('verticalRatio',.8,.25,1.5)*hAssist,-1,1)*(settings.invertY?-1:1)];
  }
  function witcherVector(dx,dy,dt,gain=2.2,vertical=.75,invertX=false,invertY=false){const mag=Math.hypot(dx,dy);if(!mag)return [0,0];const speed=mag/clamp(dt,8,80),boost=1+.25*clamp(speed/.7,0,1),strength=Math.tanh(speed*gain*boost);const assist=Math.abs(dx)>2.5*Math.abs(dy)?(.55+.45*Math.min(1,Math.abs(dy/dx)*2.5)):1;return [dx/mag*strength*(invertX?-1:1),clamp(dy/mag*strength*vertical*assist,-1,1)*(invertY?-1:1)];}
  function witcherCamera(dx,dy,dt){return witcherVector(dx,dy,dt,settings.swipeGain,wowNum('wtVertical',.75,.35,1.3),settings.invertX,settings.invertY);}
  const wtStopDelay=()=>wowNum('wtStop',32,20,80);
  // Smooth horizontal response from small adjustments to a fast flick.
  function turnFactor(speed){
    const t=clamp((speed-.06)/.36,0,1);
    return .56+1.02*t*t*(3-2*t);
  }
  function precisionVector(dx,dy,dt){const mag=Math.hypot(dx,dy);if(!mag)return [0,0];const speed=mag/Math.max(8,Math.min(80,dt));const gain=wowNum('swipeGain',3.5,.4,4);const input=speed*gain*(settings.adaptiveCamera?(.75+.65*Math.min(1,speed/1.2)):1);const strength=Math.min(1,Math.tanh(input*1.15));let x=dx/mag*strength,y=dy/mag*strength;
    if(settings.adaptiveCamera&&settings.cameraMode==='screen'){x*=turnFactor(Math.abs(dx)/clamp(dt,8,80));y*=turnFactor(Math.abs(dy)/clamp(dt,8,80));}
    if(settings.wowHorizontalAssist&&Math.abs(dx)>2.5*Math.abs(dy))y*=.45+.55*Math.min(1,Math.abs(dy/dx)*2.5);return [x*(settings.invertX?-1:1),y*(settings.invertY?-1:1)];}
  function wowCamera(x,y){return isWoW()&&!menuMode?[clamp(x,-1,1),clamp(y*wowNum('verticalRatio',.8,.25,1.5),-1,1)]:[x,y];}
  let hitBounds=null,hitAt=-Infinity;function hitStream(){const now=performance.now();if(now-hitAt>80){hitBounds=streamBounds();hitAt=now;}return hitBounds;}
  window.addEventListener('resize',()=>{hitAt=-Infinity;});window.visualViewport?.addEventListener('resize',()=>{hitAt=-Infinity;});
  function wowHoldEligible(){return (!openPanel||itemContext())&&settings.wowHoldEnabled!==false&&isWoW()&&enabled&&!edit&&!!panel?.hidden&&!document.hidden&&active.size===0&&latchedModifiers.size===0;}
  let holdRing,rightMarker,markerTimer;
  function markRightTouch(x,y){
    if(!rightMarker||!settings.rightClickMarker)return;
    clearTimeout(markerTimer);rightMarker.style.left=x+'px';rightMarker.style.top=y+'px';rightMarker.hidden=false;
    markerTimer=setTimeout(()=>{rightMarker.hidden=true;},650);
  }
  function inventoryProgress(x,y,ms){
    if(!holdRing)return;
    holdRing.hidden=true;
    if(!ms||!itemContext()||!visible||y<0)return;
    holdRing.style.left=x+'px';
    holdRing.style.top=y+'px';
    holdRing.style.setProperty('--hold-time',ms+'ms');
    holdRing.innerHTML='<svg viewBox="0 0 64 64" fill="none" stroke-width="2.5"><circle cx="32" cy="32" r="29" stroke="#19212a88"/><circle cx="32" cy="32" r="29" stroke="#f1f5f6" pathLength="100" stroke-dasharray="100"/></svg>';
    holdRing.hidden=false;
  }
  const wowHoldBridge=createWowHoldBridge(()=>performance.now(),wowHoldEligible,()=>{},setTimeout,clearTimeout,()=>settings.wowHoldMs,()=>settings.wowHoldTravel,inventoryProgress,()=>[wowNum('rightOffsetX',0,-8,8),wowNum('rightOffsetY',0,-8,8)]);
  rtcProbe.setMouseObserver(wowHoldBridge.observe);
  // Capture only a real, single-finger game-surface gesture. Native events are
  // never prevented here, and drag/multitouch/reset aborts the right-click.
  window.addEventListener('touchstart',ev=>{
    wowHoldBridge.cancel(ev.isTrusted&&ev.touches.length===1);
    if(!ev.isTrusted||!wowHoldEligible()||ev.touches.length!==1||ev.changedTouches.length!==1)return;
    const t=ev.changedTouches[0],path=ev.composedPath();
    if(path.includes(root)||path.some(el=>el instanceof Element&&el.matches('button,a,input,textarea,select,[contenteditable=true],[role=button],[role=dialog]')))return;
    const b=hitStream();
    if(b&&t.clientX>=b.left&&t.clientX<=b.right&&t.clientY>=b.top&&t.clientY<=b.bottom){
      inventoryTap(t,b);
    }
  },{capture:true,passive:true});
  window.addEventListener('touchmove',ev=>{
    if(ev.touches.length!==1){wowHoldBridge.cancel();return;}
    for(const t of ev.changedTouches||[])wowHoldBridge.move(t.identifier,t.clientX,t.clientY);
  },{capture:true,passive:true});
  for(const type of ['touchend','touchcancel'])window.addEventListener(type,ev=>{
    if(type==='touchcancel'||ev.touches.length){wowHoldBridge.cancel();return;}if(screenGesture?.claimed)wowHoldBridge.drag();
    for(const t of ev.changedTouches||[])wowHoldBridge.end(t.identifier,t.clientX,t.clientY,ev.isTrusted===true);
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
  const cyberStopDelay=()=>profile==='cyberpunk'&&!buttons[6].pressed&&!buttons[7].pressed?wowNum('cpHipStop',25,20,80):wowNum('cpStop',45,20,80);
  function screenMove(g,x,y){if(!Number.isFinite(x)||!Number.isFinite(y))return false;const now=performance.now(),dx=x-g.x,dy=y-g.y,mag=Math.hypot(dx,dy);
    if((isWoW()&&settings.wowPrecision)||(isCyber()&&settings.cpPrecision)||(profile==='witcher'&&settings.wtPrecision)){
      const first=!g.claimed, elapsed=now-g.startedAt, d=Math.hypot(x-g.startX,y-g.startY);
      if(first&&(d<claimThreshold(d,elapsed)||(isWoW()&&wowHoldBridge.protectCamera(x,y))))return false;
      if(!first&&mag<(profile==='cyberpunk'&&(buttons[6].pressed||buttons[7].pressed)?Math.min(.35,wowNum('swipeJitter',.7,.2,3)):wowNum('swipeJitter',.7,.2,3)))return true;
      if(first){g.claimed=true;}
      const [ax,ay]=(profile==='witcher'?witcherCamera:isCyber()?cyberVector:precisionVector)(first?x-g.startX:dx,first?y-g.startY:dy,first?elapsed:now-g.at);
      screenAxis(ax,ay);g.x=x;g.y=y;g.at=now;g.lastMotionAt=now;wake();armScreenStop(profile==='witcher'?wtStopDelay():isCyber()?cyberStopDelay():wowNum('swipeStop',35,25,100));return true;
    }
if(!g.claimed){if(Math.hypot(x-g.startX,y-g.startY)<swipeThreshold()||(isWoW()&&wowHoldBridge.protectCamera(x,y)))return false;g.claimed=true;g.x=x;g.y=y;g.at=now; // use initial direction, not a jump from the joystick center
      const d=Math.hypot(x-g.startX,y-g.startY);const v=Math.min(.85,d/24*settings.swipeGain);screenAxis((x-g.startX)/d*v*(settings.invertX?-1:1),(y-g.startY)/d*v*(settings.invertY?-1:1));
    }else if(mag>=(isWoW()?Math.max(.7,Number(settings.swipeJitter)||.7):.7)){const dt=Math.max(8,Math.min(80,now-g.at)),speed=mag/dt;const strength=Math.min(1,speed*settings.swipeGain*(!isWoW()||settings.adaptiveCamera?(.75+.65*Math.min(1,speed/1.2)):1));screenAxis(dx/mag*strength*(settings.invertX?-1:1),dy/mag*strength*(settings.invertY?-1:1));g.x=x;g.y=y;g.at=now;}else return true;
    wake();g.lastMotionAt=now;armScreenStop(isWoW()?wowNum('swipeStop',35,25,100):isCyber()?cyberStopDelay():50);return true;}
  // Strict isolation for Cyberpunk; WoW native secondary touches remain native until release.
  // Ownership survives reset until end/cancel, preventing an orphan native release.
  const ownedTouch=new Set(), ownedPointer=new Map();

  let compatGuard=null;
  // v1.1.8 motion-only ownership: do not cancel native down/up or contextmenu.
  function clearWowGuard(){recentNativeWow=[];}
  function setWowUiMode(on){if(!isWoW())return false;reset('wow-native-ui');wowUiMode=!!on;compatGuard=null;clearWowGuard();nativeWowTouches.clear();nativeWowPointers.clear();return true;}
  // Native UI owns its entire touch lifecycle, even while a camera finger is held.
  const nativeWowTouches=new Map(),nativeWowPointers=new Map();let recentNativeWow=[];
  function noteNativeWow(x,y){const now=performance.now();recentNativeWow=recentNativeWow.filter(t=>now-t.at<600).slice(-12);recentNativeWow.push({x,y,at:now});}
  function nativeWowClick(ev){if(!isWoW())return false;const now=performance.now();return [...nativeWowTouches.values(),...nativeWowPointers.values(),...recentNativeWow.filter(t=>now-t.at<600)].some(t=>Math.hypot(ev.clientX-t.x,ev.clientY-t.y)<26);}
  window.addEventListener('blur',()=>{nativeWowTouches.clear();nativeWowPointers.clear();recentNativeWow=[];});
  function nativeWowTouch(t){nativeWowTouches.set(t.identifier,{x:t.clientX,y:t.clientY});noteNativeWow(t.clientX,t.clientY);}
  function blockCameraTouch(ev,owned,ts){if(!owned.length)return; // A trusted mixed event cannot be selectively cancelled. Prefer native UI in WoW.
    if(isWoW()&&owned.length!==ts.length)return;
    blockEvent(ev,'isolatedCameraEvents');}
  const strictCamera=()=>profile==='witcher'?!!settings.wtStrict:isCyber()&&settings.cpStrict;
  function blockEvent(ev,key){if(ev.cancelable)ev.preventDefault();ev.stopImmediatePropagation();}
  function rememberEnd(x,y){compatGuard={x,y,until:performance.now()+450};}
  function touchOwned(ev){const ts=Array.from(ev.changedTouches||[]);return ts.filter(t=>ownedTouch.has(t.identifier));}
  window.addEventListener('touchstart',ev=>{
    if(isWoW()&&!ev.composedPath().includes(root)){clearWowGuard();}
    for(const t of ev.changedTouches||[])ownedTouch.delete(t.identifier);if(nativeSurfaceMode()||!screenActive())return;
    const ts=Array.from(ev.changedTouches||[]);let owned=0;
    for(const t of ts){const nativeSecond=isWoW()&&!!screenGesture;
      if(nativeSecond||!gamePoint(ev,t.clientX,t.clientY)){if(isWoW()&&!ev.composedPath().includes(root)){nativeWowTouch(t);}continue;}
      if(strictCamera()){ownedTouch.add(t.identifier);owned++;}

      screenTouches.set(t.identifier,true);
      if(screenTouches.size===1&&!screenGesture){const now=performance.now();screenGesture={id:t.identifier,startX:t.clientX,startY:t.clientY,x:t.clientX,y:t.clientY,at:now,startedAt:now,distance:0,claimed:false};

      }
      else{stopScreen('multitouch');screenGesture=null;}
    }
    if(owned){blockCameraTouch(ev,touchOwned(ev),ts);}else if(ts.length){compatGuard=null;suppressClick=null;}
  },{capture:true,passive:false});
  window.addEventListener('touchmove',ev=>{
    const owned=touchOwned(ev),ts=Array.from(ev.changedTouches||[]);
    if(nativeSurfaceMode()&&!owned.length)return;
    if(isWoW())for(const t of ts)if(nativeWowTouches.has(t.identifier))nativeWowTouches.set(t.identifier,{x:t.clientX,y:t.clientY});

    let claimed=false;
    if(screenActive()&&screenGesture&&screenTouches.size===1){const g=screenGesture,t=ts.find(t=>t.identifier===g.id);if(t){claimed=screenMove(g,t.clientX,t.clientY);}}
    if(isWoW()&&claimed&&screenGesture&&!screenGesture.routeClaimLogged){screenGesture.routeClaimLogged=true;wowHoldBridge.drag();}
    if(owned.length){blockCameraTouch(ev,owned,ts);}
    else if(claimed&&ts.length===1){if(ev.cancelable)ev.preventDefault();if(settings.isolateSticks)ev.stopImmediatePropagation();}
  },{capture:true,passive:false});
  for(const type of ['touchend','touchcancel'])window.addEventListener(type,ev=>{
    const ts=Array.from(ev.changedTouches||[]),owned=touchOwned(ev);if(nativeSurfaceMode()&&!owned.length){return;}
    for(const t of ts){if(nativeWowTouches.delete(t.identifier)){noteNativeWow(t.clientX,t.clientY);}if(ownedTouch.delete(t.identifier))rememberEnd(t.clientX,t.clientY);screenTouches.delete(t.identifier);if(screenGesture?.id!==t.identifier)continue;
      const g=screenGesture;

      if(g.claimed&&type==='touchend')suppressClick={x:t.clientX,y:t.clientY,until:performance.now()+350};stopScreen(type==='touchcancel'?'cancel':'end');screenGesture=null;
    }
    if(owned.length){blockCameraTouch(ev,owned,ts);}
  },{capture:true,passive:false});
  window.addEventListener('pointerdown',ev=>{if(ev.pointerType!=='touch')return;ownedPointer.delete(ev.pointerId);screenPointers.delete(ev.pointerId);nativeWowPointers.delete(ev.pointerId);compatGuard=null;suppressClick=null;if(nativeSurfaceMode())return;if(isWoW()&&!ev.composedPath().includes(root))clearWowGuard();compatGuard=null;suppressClick=null;if(isWoW()&&(screenGesture||ownedPointer.size||!gamePoint(ev,ev.clientX,ev.clientY))&&!ev.composedPath().includes(root)){nativeWowPointers.set(ev.pointerId,{x:ev.clientX,y:ev.clientY});noteNativeWow(ev.clientX,ev.clientY);return;}if(gamePoint(ev,ev.clientX,ev.clientY)){suppressClick=null;screenPointers.set(ev.pointerId,[ev.clientX,ev.clientY,performance.now()]);if(strictCamera()){ownedPointer.set(ev.pointerId,true);blockEvent(ev,'isolatedCameraEvents');}}},{capture:true,passive:false});
  window.addEventListener('pointermove',ev=>{if(nativeSurfaceMode()&&!ownedPointer.has(ev.pointerId))return;if(nativeWowPointers.has(ev.pointerId)){nativeWowPointers.set(ev.pointerId,{x:ev.clientX,y:ev.clientY});return;}if(ownedPointer.has(ev.pointerId)){blockEvent(ev,'isolatedCameraEvents');return;}const p=screenPointers.get(ev.pointerId);if(p&&screenActive()&&settings.isolateSticks&&screenPointers.size===1&&screenTouches.size<=1&&!(isWoW()&&wowHoldBridge.protectCamera(ev.clientX,ev.clientY))&&Math.hypot(ev.clientX-p[0],ev.clientY-p[1])>=claimThreshold(Math.hypot(ev.clientX-p[0],ev.clientY-p[1]),performance.now()-p[2])){if(ev.cancelable)ev.preventDefault();ev.stopImmediatePropagation();}},{capture:true,passive:false});
  for(const type of ['pointerup','pointercancel'])window.addEventListener(type,ev=>{if(nativeWowPointers.delete(ev.pointerId))noteNativeWow(ev.clientX,ev.clientY);screenPointers.delete(ev.pointerId);if(ownedPointer.delete(ev.pointerId)){rememberEnd(ev.clientX,ev.clientY);blockEvent(ev,'isolatedCameraEvents');}},{capture:true,passive:false});
  for(const type of ['mousedown','mouseup','click','dblclick','contextmenu'])window.addEventListener(type,ev=>{if(ev.composedPath().includes(root))return;if(nativeSurfaceMode()){return;}if(isWoW()&&(type!=='click'||ev.button===2)){return;}if(nativeWowClick(ev)){return;}if(!isWoW()&&compatGuard&&performance.now()<compatGuard.until&&Math.hypot(ev.clientX-compatGuard.x,ev.clientY-compatGuard.y)<32){blockEvent(ev,'blockedCompatibilityEvents');return;}if(type==='click'&&screenActive()&&suppressClick&&performance.now()<suppressClick.until&&Math.hypot(ev.clientX-suppressClick.x,ev.clientY-suppressClick.y)<24){suppressClick=null;ev.preventDefault();ev.stopImmediatePropagation();return;}},{capture:true,passive:false});
  function bindStick(e,id,knob){
    let current=null, originX=0, originY=0, radius=1, visualRadius=1, lastX=0,lastY=0,lastAt=0, swipeTimer=null, floatStyle=null;
    const menuStick=id.startsWith('menu_');const index=id==='move'||id==='menu_move'?0:2, camera=index===2;
    let runTimer=null,runReady=false;let steered=false;
    function clearRunHint(){
      clearTimeout(runTimer);runTimer=null;runReady=false;
      e.classList?.remove('run-ready');
    }
    function trackRun(dx,dy){
      if(id!=='move'||profile!=='wow'||!settings.autoRunButton||menuMode||edit)return;
      if(-dy*radius<sprintBoundary+6||Math.abs(dx)>-dy*.48){clearRunHint();return;}
      if(runTimer!==null||runReady)return;
      runTimer=setTimeout(()=>{
        runTimer=null;
        if(current===null||!canControl()||edit||profile!=='wow')return;
        runReady=true;e.classList?.add('run-ready');
      },320);
    }
    let dialogueArmed=true,sprintOutside=false,sprintBoundary=1;
    let steerLeft=1,steerRight=1,steerPrevious=0,previousSteerTiming=null;
    const drivingStick=()=>id==='move'&&profile==='cyberdrive'&&!menuMode;
    const dialogueStick=()=>id==='menu_move'&&isCyber()&&menuMode&&menuNavMode==='dialogue';
    function setAxis(x,y){
      if(camera&&!menuStick)[x,y]=wowCamera(x,y);
      if(axes[index]===x&&axes[index+1]===y)return;
      axes[index]=x;axes[index+1]=y;change();

    }
    function move(x,y,eventAt,source,coalesced=0,used=false){
      if(!Number.isFinite(x)||!Number.isFinite(y))return;
      if(edit){const r=hud.getBoundingClientRect();if(r.width&&r.height){settings.positions[id]=[Math.max(3,Math.min(97,(isWoW()&&settings.leftHanded?1-(x-r.left)/r.width:(x-r.left)/r.width)*100)),Math.max(6,Math.min(94,(y-r.top)/r.height*100))];layout();}return;}
      if(camera&&!menuStick&&settings.cameraMode==='swipe'){
        const now=performance.now(),dx=x-lastX,dy=y-lastY,dt=Math.max(8,Math.min(80,now-lastAt));
        const mag=Math.hypot(dx,dy);if(mag<settings.swipeJitter)return; // accumulate small movements, ignore stationary noise
        lastX=x;lastY=y;lastAt=now;
        const speed=mag/dt, gain=settings.adaptiveCamera?(.65+.85*Math.min(1,speed/1.2)):1;
        const strength=curve(Math.min(1,speed*settings.swipeGain*gain),settings.curve);
        const [ax,ay]=profile==='witcher'&&settings.wtPrecision?witcherCamera(dx,dy,dt):isCyber()&&settings.cpPrecision?cyberVector(dx,dy,dt):isWoW()&&settings.wowPrecision?precisionVector(dx,dy,dt):[dx/mag*strength*(settings.invertX?-1:1),dy/mag*strength*(settings.invertY?-1:1)];
        setAxis(ax,ay);if(!settings.lightweight)knob.style.transform=`translate3d(${ax*visualRadius}px,${ay*visualRadius}px,0)`;
        clearTimeout(swipeTimer);swipeTimer=setTimeout(()=>{setAxis(0,0);knob.style.transform='';swipeTimer=null;},profile==='witcher'?wtStopDelay():isCyber()?cyberStopDelay():settings.swipeStop);return;
      }
      const dx=(x-originX)/radius,dy=(y-originY)/radius;
      trackRun(dx,dy);

      if(drivingStick()){
        // Rebase only at saturation so reversal responds on the next movement, without excess drag travel.
        const distance=x-originX,span=distance<0?steerLeft:steerRight,raw=clamp(distance/span,-1,1);
        if(Math.abs(distance)>span)originX=x-raw*span;
        const dead=wowNum('cpSteerDead',.035,.01,.10),exponent=wowNum('cpSteering',2.40,1,2.5),comp=wowNum('cpSteerComp',0,0,.25);
        const result=driveSteering(raw,steerPrevious,dead,exponent,comp,settings.cpWheelFilter,wowNum('cpWheelResponse',.10,0,.18),wowNum('cpWheelOuterBoost',0,0,.65));
        steerPrevious=result.raw;setAxis(result.output,0);
        
        knob.style.transition='none';knob.style.transform=`rotate(${steerPrevious*120}deg)`;return;
      }
      const mag=Math.hypot(dx,dy), unitX=mag?dx/mag:0,unitY=mag?dy/mag:0;
      const dead=Math.max(.01,Math.min(.3,Number(settings.deadzone)||.06));
      const normalized=Math.max(0,(Math.min(1,mag)-dead)/(1-dead));
      const gain=camera&&!menuStick?settings.sensitivity:1;
      const strength=Math.min(1,curve(normalized,menuStick?'linear':camera?settings.curve:settings.moveCurve)*gain);
      let ax=unitX*strength*(camera&&!menuStick&&settings.invertX?-1:1);
      const ay=unitY*strength*(camera&&!menuStick&&settings.invertY?-1:1);
      if(isWoW()&&id==='move'&&autoRunning&&settings.wowSteerRun){if(mag*radius>5)steered=true;if(dy>.3){stopAuto();setAxis(ax,ay);}else{ax=clamp(ax,-.85,.85);setAxis(ax,-Math.sqrt(Math.max(0,1-ax*ax)));}}else setAxis(ax,ay);
      const visual=Math.min(1,mag)*visualRadius;
      if(!settings.lightweight)knob.style.transform=`translate3d(${unitX*visual}px,${unitY*visual}px,0)`;
    }
    function start(k,x,y){
      if(current!==null||(!canControl()&&!edit))return false;wake();
      const r=e.getBoundingClientRect();if(!r.width||!r.height)return false;
      const floating=!menuStick&&!edit&&(camera?settings.cameraOrigin==='floating'||settings.cameraMode==='swipe':settings.moveOrigin==='floating');
      steered=false;      if(!camera&&!edit&&!(isWoW()&&id==='move'&&settings.wowSteerRun&&autoRunning))stopAuto();
      originX=floating?x:r.left+r.width/2;originY=floating?y:r.top+r.height/2;
      radius=Math.max(1,Math.min(r.width,r.height)*(camera?.29:profile==='witcher'&&!menuStick?wowNum('wtMoveTravel',.48,.34,.65):!menuStick&&id==='move'&&profile!=='cyberdrive'?wowNum('moveTravel',.34,.22,.55):.34));visualRadius=r.width*.28;
      if(drivingStick()&&!edit){
        const bounds=hud.getBoundingClientRect();
        // Keep the steering calibration independent of the larger visible control.
        const base=Math.min(88*wowNum('cpSteerReferenceSize',settings.size,.65,1.4),bounds.height*.25);
        const travel=Math.max(20,base*wowNum('cpSteerTravel',1.60,.35,1.8));
        // Real-wheel feel: identical degrees per pixel in either direction, even near an edge.
        steerLeft=steerRight=travel;steerPrevious=0;previousSteerTiming=null;knob.style.transition='none';knob.style.transform='rotate(0deg)';
      }
      if(id==='move')e.classList?.add('moving');
      current=k;active.set(k,end);lastX=x;lastY=y;lastAt=performance.now();dialogueArmed=true;sprintOutside=false;sprintBoundary=Math.min(r.width,r.height)/2;
      if(camera&&!menuStick&&settings.cameraMode==='swipe'&&!edit){setAxis(0,0);}else move(x,y);return true;
    }
    function end(normal=false){if(current===null)return;
      const latch=runReady&&normal===true&&canControl()&&!edit&&profile==='wow'&&settings.autoRunButton;
      clearRunHint();
      if(id==='move')e.classList?.remove('moving');
      active.delete(current);current=null;clearTimeout(swipeTimer);swipeTimer=null;
      if(latch){autoRunning=true;setAxis(0,-1);e.classList?.add('run-locked');}
      else if(isWoW()&&id==='move'&&autoRunning&&settings.wowSteerRun&&!edit&&normal&&steered)setAxis(0,-1);else{if(id==='move'&&autoRunning)stopAuto();setAxis(0,0);}if(drivingStick()){knob.style.transition=normal?'transform '+wowNum('cpWheelReturnMs',120,0,300)+'ms ease-out':'none';knob.style.transform='rotate(0deg)';}else{knob.style.transition='';knob.style.transform='';}if(floatStyle){e.style.left=floatStyle[0];e.style.top=floatStyle[1];floatStyle=null;}if(edit)save();}
    end.isMove=!camera;
    const consume=ev=>{if(ev.cancelable)ev.preventDefault();ev.stopPropagation();};
    const matching=ev=>typeof current==='string'&&current.startsWith('touch:')?latestChangedTouch(ev,Number(current.slice(6))):null;
    function floatMoveAt(x,y){
      const r=hud.getBoundingClientRect();
      floatStyle=[e.style.left,e.style.top];if(!drivingStick()){e.style.left=(x-r.left)+'px';e.style.top=(y-r.top)+'px';}
    }
    const floatingCyberMove=()=>id==='move'&&isCyber()&&!menuMode&&!edit&&settings.moveOrigin==='floating';
    function touch(ev){
      consume(ev);
      if(ev.type==='touchstart'){if(current!==null)return;const t=ev.changedTouches[0];if(t&&start('touch:'+t.identifier,t.clientX,t.clientY)&&floatingCyberMove())floatMoveAt(t.clientX,t.clientY);}
      else if(ev.type==='touchmove'){const t=matching(ev);if(t)move(t.clientX,t.clientY,ev.timeStamp,'touch');}
      else if(matching(ev)){end(ev.type==='touchend');}
    }
    stickRoutes.set(e,{element:e,touch,startFloating(k,x,y){if(!floatingCyberMove()||!start(k,x,y))return false;floatMoveAt(x,y);return true;},moveFloating(x,y,eventAt){if(floatStyle&&current!==null)move(x,y,eventAt,'touch');},endFloating(normal){if(floatStyle)end(normal);}});
    for(const type of captureTypes)e.addEventListener(type,touch,{passive:false});
    e.addEventListener('pointerdown',ev=>{if(ev.pointerType==='touch')return;consume(ev);if(start('pointer:'+ev.pointerId,ev.clientX,ev.clientY)){try{e.setPointerCapture(ev.pointerId);}catch(_){}}});
    e.addEventListener('pointermove',ev=>{if(current==='pointer:'+ev.pointerId){consume(ev);if(drivingStick()){const q=latestPointerSample(ev);move(q.sample.clientX,q.sample.clientY,q.sample.timeStamp,'pointer',q.count,q.used);}else move(ev.clientX,ev.clientY,ev.timeStamp);}});
    for(const type of ['pointerup','pointercancel','lostpointercapture'])e.addEventListener(type,ev=>{if(current==='pointer:'+ev.pointerId){consume(ev);end(type==='pointerup');}});
    e.addEventListener('contextmenu',ev=>ev.preventDefault());
  }
  function beginButtonLook(ev){
    if(!(profile==='witcher'?settings.wtDragLook:isCyber()&&settings.cpDragLook)||menuMode||settings.cameraMode==='native')return null;
    const now=performance.now();const g={id:'button:'+ev.pointerId,startX:ev.clientX,startY:ev.clientY,x:ev.clientX,y:ev.clientY,at:now,startedAt:now,distance:0,claimed:false};
    return g;
  }
  function moveButtonLook(g,ev){if(!g||!canControl()||!Number.isFinite(ev.clientX)||!Number.isFinite(ev.clientY))return;if(buttonLook!==g){if(buttonLook||screenGesture||Math.hypot(ev.clientX-g.startX,ev.clientY-g.startY)<claimThreshold(Math.hypot(ev.clientX-g.startX,ev.clientY-g.startY),performance.now()-g.startedAt))return;buttonLook=g;}if(buttonLook!==g)return;const now=performance.now();screenMove(g,ev.clientX,ev.clientY);}
  function endButtonLook(g){if(!g||buttonLook!==g)return;stopScreen('end');buttonLook=null;}
  let switchAfterExit=null;
  const promptLabels=["A","B","X","Y","LB","RB","LT","RT","View","Menu","LS","RS","D↑","D↓","D←","D→"];
  function combinedPressure(y,center,halfTravel,dead=.08,exponent=1,brakeExponent=exponent,brakeTravel=1,brakeDead=dead){if(![y,center,halfTravel,dead,exponent,brakeExponent,brakeTravel,brakeDead].every(Number.isFinite)||halfTravel<=0)return {raw:0,gas:0,brake:0};const raw=clamp((center-y)/Math.max(1,halfTravel),-1,1);const gas=raw>0?Math.pow(clamp((raw-dead)/(1-dead),0,1),exponent):0;const brake=raw<0?Math.pow(clamp((-raw-brakeDead)/Math.max(.01,brakeTravel-brakeDead),0,1),brakeExponent):0;return {raw,gas,brake};}
  function pedalOrigin(y,center,half){return Math.abs(y-center)<=half*.20?{center:y,floating:true}:{center,floating:false};}
  function radialVector(dx,dy,radius){if(![dx,dy,radius].every(Number.isFinite)||radius<=0)return [0,0];const d=Math.hypot(dx,dy);if(d<8)return [0,0];const a=Math.min(1,(d-8)/Math.max(1,radius-8));return [dx/d*a,dy/d*a];}

  const spokeButtons=[12,15,13,14];
  function makeControl(spec){const [id,code,originalLabel,,,,icon]=spec;const label=originalLabel;const stick=code==='stick';const e=make('button','ctrl'+(stick?' stick':''),stick?'':label);e.type='button';e.setAttribute('aria-label',label); const knob=stick?make('span','knob'):null;if(knob){e.append(knob);setIcon(knob,'compass',label);}else setIcon(e,icon||(id==='autorun'?'run':id),label);
    paintAction(e,id);
    if(id==='wow_friend'||id==='wow_enemy'){e.classList.add('shortcut-label');e.textContent=id==='wow_friend'?'Ally / LB':'Enemy / RB';}
    if(id==='cd_combined'){e.classList.add('combined-pedal');e.innerHTML='<span class="combined-label combined-gas">GAS</span><span class="combined-track"><span class="combined-neutral"></span><span class="combined-thumb"></span></span><span class="combined-label combined-brake">BRAKE / R</span>';e.style.setProperty('--pedal-position','50%');e.dataset.pressure='0';}
    if(id==='mn_shoulders'||id==='mn_triggers'||id==='wow_modboth'||(typeof code==='string'&&code.startsWith('shortcut:'))){e.classList.add('shortcut-label');e.textContent=id==='mn_shoulders'?'LB+RB':id==='mn_triggers'?'LT+RT':id==='wow_modboth'?'LT+RT':label;}
    nodes.set(id,e);hud.append(e);if(['menu_move','menu_scroll','mn_a','mn_b'].includes(id)){const l=make('span','menulabel',({'menu_move':'NAV','menu_scroll':'SCROLL','mn_a':'OK','mn_b':'BACK'})[id]);e.append(l);}
    
    if(stick){bindStick(e,id,knob);return;}
    if(code==='auto')autoNode=e;
    const route={down:null,move:null,end:null};
    const down=ev=>{
      if(inventoryBlocked(id))return;
      if(isWoW())wowHoldBridge.cancel();
      if((!edit&&!canControl()))return;wake();ev.preventDefault();ev.stopPropagation();const p=ev.pointerId;if(active.has(p)||e.dataset.hold)return;
      e.dataset.hold=String(p);try{e.setPointerCapture(p);}catch(_){}let move,release;
      if(edit){
        const slot=slotIDs.indexOf(id);
        let dragged=false;
        move=v=>{
          if(slot>=0&&!dragged&&Math.hypot(v.clientX-ev.clientX,v.clientY-ev.clientY)<9)return;
          dragged=true;
          const r=hud.getBoundingClientRect();if(!r.width||!r.height)return;settings.positions[id]=[Math.max(3,Math.min(97,(isWoW()&&settings.leftHanded?1-(v.clientX-r.left)/r.width:(v.clientX-r.left)/r.width)*100)),Math.max(6,Math.min(94,(v.clientY-r.top)/r.height*100))];layout();};
        release=v=>{
          if(slot>=0&&!dragged&&v?.type==='pointerup'&&Math.hypot(v.clientX-ev.clientX,v.clientY-ev.clientY)<9){
            settings.ctHidden={...settings.ctHidden,[slot]:true};
            reflowSkills(settings);
            config=activeConfig();layout();
          }
          save();
        };
      }
      else if(code==='act'){
        e.classList.add('held');const endAction=actionPress(slotIDs.indexOf(id));move=()=>{};
        release=v=>{e.classList.remove('held');endAction(v?.type==='pointerup'&&settings.ctPad);};
      }
      else if(code==='auto'){toggleAuto();move=()=>{};release=()=>{};}
      else if(isWoW()&&!menuMode&&(id==='wow_friend'||id==='wow_enemy'||(id==='interact'&&[4,5].includes(interactIndex())))){const i=code==='interact'?interactIndex():code;holdModifier(i,p,true);e.classList.add('held');move=()=>{};release=()=>{holdModifier(i,p,false);e.classList.remove('held');};}
      else if(isWoW()&&menuMode&&typeof code==='string'&&code.startsWith('shortcut:')){const list=[4,5,Number(code.slice(9))],owner={},started=performance.now();for(const i of list)holdModifier(i,owner,true);e.classList.add('held');move=()=>{};release=v=>{releaseShortcut(list,owner,started,v?.type==='pointerup');e.classList.remove('held');};}
      else if(isWoW()&&(menuMode||id.startsWith('wow_mod'))&&(code==='shoulders'||code==='triggers'||[4,5,6,7].includes(code))){const list=code==='shoulders'?[4,5]:code==='triggers'?[6,7]:[code];const sticky=settings.wowModifierToggle&&(code==='shoulders'||code==='triggers'||code===6||code===7);move=()=>{};if(sticky){toggleModifier(id,list,e);release=v=>{if(v?.type!=='pointerup')unlatchModifier(id);};}else{for(const i of list)holdModifier(i,p,true);e.classList.add('held');release=()=>{for(const i of list)holdModifier(i,p,false);e.classList.remove('held');};}}
      else if(code==='combined'){const r=e.getBoundingClientRect(),half=r.height*.40,origin=pedalOrigin(ev.clientY,r.top+r.height/2,half),center=origin.center;const throttle=7,brake=6;const pressure=v=>{const q=combinedPressure(v.clientY,center,half,wowNum('cpCombinedDead',.08,.02,.2),wowNum('cpPedalCurve',1.45,.7,2),wowNum('cpBrakeCurve',.8,.5,2),wowNum('cpBrakeTravel',.75,.5,1),wowNum('cpBrakeDead',.04,.01,.15));if(q.gas>0){btn(brake,0);btn(throttle,q.gas);}else{btn(throttle,0);btn(brake,q.brake);}e.style.setProperty('--pedal-position',((1-q.raw)*50)+'%');e.dataset.pressure=String(Math.round(Math.max(q.gas,q.brake)*100));e.style.setProperty('--pedal-pressure',(Math.max(q.gas,q.brake)*100)+'%');e.classList.toggle('combined-forward',q.gas>0);e.classList.toggle('combined-back',q.brake>0);};pressure(ev);move=pressure;release=()=>{btn(7,0);btn(6,0);e.style.setProperty('--pedal-position','50%');e.dataset.pressure='0';e.style.setProperty('--pedal-pressure','0%');e.classList.remove('combined-forward');e.classList.remove('combined-back');};}
      else {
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
      const end=v=>{route.move=route.end=null;active.delete(p);delete e.dataset.hold;e.removeEventListener('pointermove',onmove);e.removeEventListener('pointerup',onend);e.removeEventListener('pointercancel',onend);e.removeEventListener('lostpointercapture',onend);release(v);if(id==='interact'&&!edit&&v?.type==='pointerup')offerTradeUse();};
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
    const parts=["!EUI_TJ1H2nQoq0FOTqhBLtlo9Tz)I51RYGmwNilXtsK6z)3FAKWecH17B71tlIltUEMlZvdIBEQkfDorQOcopCNNQIq6RQiM)SSMXGllWASjk)uKWeNKwquhCzoRUGuK9uvccxui4kteb(OdymIAnrs(Xt2nxBOCcwc3Y3hP(3ASKCsUj2mdqcQwrMWOxFnwwmxFfJCObngq3JHvkAEdie6AHbg(1NVsCXUm2HqETWrDk65yk87yxt44fmiXGFYf1ATG)Z0c9kEsWogSGgSJj0Yv6gWWgWzMkHYl5rgWriE9ABYY9HGsHRpvCHIBUc4wiPeUgd1OY3dTYC91cdaZsyPuCX(ujXQbGgkUGd3as6FIQOlOmQ(kq8yxGVsbzwZYJPffeEVY(axvbOr3IUlRAfM77QRCgn)SSvsrD5kiU0g(afBIT8uaSpAfTG8uYvlOCRkfJoZDXHMSFo9Ac3VruGaFooxkYixQZSq5IAU(2atGatmOcguGT3iayOv)NVcxruMWOYCgXPcczrBv5Ychu2ktvWjkf0gUIcAMhIWl2dx9mYsTRcCxFk8eeagHe16PlpfZlj7jycjLx64SGQGFHmt(PPvkamcvIxtQWfgDMyAACsvUy9cSgGAYPUWGc2boP1g8I70H4h39gTTkJrutmtHIdY9jtZYM(8tp5OJZSPUceNj3xo6GBL0uNu3b2wQG1cj5EpAKnfqLWYq7YfWYi7sSzz6oVeyOrNTwmldhcP4IYofyaAPqsmLIrEMu6kzLrdMHlnk7UsPP0mObbOQoi)8kkJycPr7ABkGMN7MQJtAt1MLlGLX2emW1JnD5sfr)l8hAcOh4VYTrgHmPxW298Xrd45DG998(9m931Z7)A98F3Z79TLN)vy597z5trztN9Sdo8)JB)7U9Xd42h162d3UBpmza3UdSVBF0Dn7rFOm7aGOw)3IL)TRV6RmtVF8x6M(S3itF0hrt)3hXhJ(LzW71dRUWAXdcGgUe0kN5guS(wotSCOYUNtlByN2MnxIUzG)JTWEpNy29SCBio(dfXjFOio9dfXJ(qr84paehde779bG5XO5AmpNmWzwFNFzX(dfJ8gyOOdS)qX4(tbhCRU38HJbO6QxXCQHhln8GUE64DgGhUZW7xhULXtBBwu)jxBBJ83XDS3YOG38nYhAC(WdUT)YjOze9WDHV5BPULMWG4bAcDG9Ac7DURTCU6pBAclK4sGoN4RQim2cH4ml0lHaEonxk(GOYd)Il93cY(GEcU8tzkaT5J7(f)2hRXMeszdgYIzcffEs1)t6fJQeuU2uc7DWlYo4uqrLe2ma8(Fqf0L8hge5ELJR4J9UZxk4nNkdboMc8VLQWTtfa6yYrsyudhrE9FPghhDEBrhj9rbwgVPMEOpuv9gI8MKppminPnJ6TlWBenXBkmFVadpGc(d1KAIjV01QxhBJG6RRw7NgVPedGTNS9mJ6(fLFoLtxJRSniRDR71qBWXvo)7i3z8QAAREZthVGwf3lXwFJ64aUulXt02DpsrkWRpBo0l7zVypHqw00BZe5yidEUOaM(q5kAbb8tT3PT1h2XxRfRbNz7DNNJzM65rrw5XdLBUXzBadTGHoWwEcrArL9bsUnr2eTTIIAaBJofIgo0L1Js5AIeNRbj1uGwXmiQzo6BYmoqX8A(TGAVDZL3KV9pmAS)HkBh5zZMU3YRjdDDaWKKgGDHucsUXna)OI0DSkWADFOi0cnFco)SsPOMBFCo2j09EuMIev4CQgCcUx3YfwZHzGDKU9G2TDoGc6JaURCtIYCfhmuRqnLZOCca5zIHG1)eUMPTT4vcPgZuzUxDa483eI1oouMic8SG7wui47jwxHL61eUoZ5OcraafZoznqKB6qoJsG9C2iTV8)a", "!EUI_TF1HwUkop4xL7dWFbiDYPLKBMEBNW2RoGsWNXyZABMeMCY7(AjidW279tlOplBj9jzjNdxBgf(mOnCLu2B61M(H2YCW9ZMcHaftywMtl)rHkNEAEcywUpwuKajrxBggYssusdQXKWLcbyYan8Ux(w32MZ04ctcLWERt4YePpzI14cUvcc5NGKSmW43pCHqvK8MivrC6B(GhCNQFOsZbPLz5o74hEHdZluaYT20BvjGZfIlmwvg6mvWYE97pfTRnLh)Kemgm0WTz4VWLBPT1pKvyvOwBus7QyMBVJWTnWTnidoGFzSLc0czUDOLxBghcf8zI8uM07)nCaEO(1lUqjuAKgc1U18P1c3IFoK(Cn(5i6tCZ9dME8i5tpZn81Cb3wISPyhR0GgYWEgsEqzi)ixXLwxMk6(hUz5zr46Aq8qxu8O3l7fq2Ou(F9h7nfnHFf)luXprzacAdxiAGqUBnk1nTuxmmiCFUgYrhHj4BLoLxS8UOLpIAS)(nBKEKYL4NtMsEpyToM2CaXZA47Jyq7wwYYxMSfrLkjqOb9Ax)8iyuf6yOUgAuyUMNX0L03GKTwq1Fdc3XtCzC)HdPGif4BtToXQ8T1f4NP0zmRZOXfUp2NNJoaUWk(lG0VhvPuiXOVdD3eLnSnco)(OO7VTIS)Vt6xZ2(EezpjmHPFkclGoJivME(2hD5BVXtFv(CuEsJ8CS0OrCMt0DUhXinMzWBoFhrDq)Gor9OPOEmzCQs)bsVwsFORCiyWVKq17uGozW3BG6pOBGIPIob6OUr6O6iDlibntCODeG0BNyiiWB63SNGx4f3)4LF093fn7MJv8btytBtANvDxZSZvugXZGUm63Vn73B63zHwfLAsv7wLJ8XVk1sJg9RodJH)G23VMZOlNJDQTLA(v3yGKfQQlh9j2U)Ry5Syh)v3mfrxOefzsJ0VrX3Yn5cwzDp2TAEcAACLzeJUqPLG(St2AwHvH26StATGzJ4wb0C70FyLPkK2ZusBZcbb4cxWtGLz52s3oHTyHHj60HTYLyUQq(0chFhHCq)2CW7OU5qvZWCt0RnecOqbXWDFJYro3U6S2yVVslsUDvLvsk0VptlB2)iA)NW)qxprdyL(9hJ4UUqQS1m7mbOTlRRnV20ZvAcXkPlJxUYYSMzRxRHN5Ui6g2AqGreoNtBuDQCr3kiKlnwMmgUxkkRCuL7R3pfKoUjbKiMxTHpPtVWcdSqWmgAWf6dUA69oRC2zl9Mmdnc2KSqdidPD59pxIDsf0CrSIXvAnMUzWObIt8ibRMXf0XTno5B5ki2rBbxhlGUlsJag2o9SqPejQDYBzs2w8gls3XjzZzA3LloD3NEErCTI)m7On0RQduHLMc)Z7qcQMNpQ2bnD7VGzPuEcmxWF5fMgrAEfuVWNGY2HXP3d5Ww0Gnc3qeopUJQnui6L8yLKkd7nK6IjlYEuTZi9jjtRlWJR7WfPQhcJffOjEVM3JmiucpdA6ki2JR2BOIDmO8j0ihQLNF2RaxdLR5s0HcWYUM9CkTH1YG0sNCqvJQM7cU4uPta9Jy9vW0gGZrGETaMJa9BbqD7OMt1aevGXUlYA6DIc1nojHMUMOaEidWc7jvSzklhqhMQzpEkF1uVCkB5qE3AKMCvJAF3zQG)nt9BAMYnjOyZMMBvdcNtYnzPgv(oYrbE)XNJ6Y3dh8147HJ(A89WjFn(E8GFni8ryJoAiJXImvT7zI(gom1rFC7o6Zk0mK7FeYCka1DjtQEXWbIy0NwA53AEy40MXpvzH91dy)VbtQssL1a(JO3tf0Mvn4XraiPtc2Ud(9RmwDQLySG6bVZSwwC6z0tZ0mEcgjD6ZFGE2L70lSrhPZAxkOHif(OHde3RYb5NVdF)aQrLRGdQpq1lkRtFZTCJXz8QP28zz1Y1VFrdFzbyS3lxi4XpHZnPTMZ0wotCzwUsJwhVhi4a9)d3O0yH3XVca", "!EUI_nFvw)PUQx0Vq)hmjAutFQo15jn9m9gMqt4we8cyTEo)87(L9gettVZZpjSyZEIflIF7kD)SxOkntkejNCLUBMz3AQ9NN2W5W0sIHyTkQFM0ANIvs1tFTGVPKwMFLonJuwkfARfXrzt5CQEfvrF8I5ew5mfzffwkQt2tW4pYkn1IEXNyHICqNtzv1gruFhwbLZxSMuWevc0S4SkLCZ6dyDbSEoS5YThGtWD7Gptj3AQ1dZMFXzNNp5UpElMaBemJFPUzE0Kd7GvUG9vk69bzAPYCJSeAcZV76PaKWMPOfrrUeynrz2n7ynfLKclKgwiuzXyk33TWIA52pwtflKC5SG9iCorvrnAaDGd9EBEOimZcZooKmcPGAxTRB1hfCzXZ3lH(RnFKmHXEuMF39xpDwoKZkk)(2OrzVAB1DGmkBN4)gN07K9xzBvB(96SK4EVXz7XUtdEW4AI5BapQWnOFgvqwYbYdCQ8ctZwY4mZoGkX3s2PHdD0AB6WmmP43EoDiLSJ2JnFnRKUKO(qiAwpkOw(mKqlRoLVUMi68)IJrcWtsHXDA7PBSsoDgPKonK6dWmemcO3zBfjDrBZSuH4imQjHTnHYj78eH0a6cJIkQm1Ie88ijJwYmJKVEG3m4KqNyw7eYBAl8Omdz5rSihMCJHZeuKr3)WmCfyWHBqGXj2wXCBBiQNFYzWKu)KrWK(izgwsrkzuHX3sMHvWr4jmLTh9HPZZVy8PxJ58Xfhl5sf23uUObdRWyHdxIrcBIdGsAeP4z4IQO8x3oXHW5zNUbNG9fC7NwyyVqdozyAWjdp6KH98obplX7PckFKuvsvVnjgeh2)GKW(h4JCZ9Dh0Qn7eD88aHGQ(n5XqzL6Do9vdvuoQAeTMjkZjlb5J4UT7zVVOt6hcr3Oqi6EmerUBoXHo3VTmCiU7EzemS2eZvNZAa(OWcamqmLBdIXdPSPzfB0g5kRvDAB1VXSkfpuI708qjVMv8SGQ1Eb29GfjnvWMOivsXCwjtu1waloRMvsVqmwUAjXCqsRsQoOzVKO0GaRUgESI62vx3uAHuu(rMaX6JyFSMbfw1InQkOX0lBR75LbDCxM1Gpo8MzStmq)8ofMDE8b4f2kYAbAqeiHyD3cGmm7DL3dBOAtUYsxOyRmo77BI8RtX2YZFVy9aqwgFeoOw3cgLR)VXDcc2rDGtO0S6dFvaC41uH2vZjzgMHtpk1L4KLKl)okWqATYqpfcFF7pE6ff59N7P)4u)5Gd8gcQGhY(Oy)cWhF846znmDrHsY5afPxwn81vi3OMskPQw1wA2gnDeN91VsuLi5cDeGoMt0AwraCG37FrkA2h(xP(EChF5cFbewi4EXAZVYJA6PffwVAb77XM7fRdaN1gy0bn8uhvXVJW8ZAnpyF0WgTVMXokQXcZdYnnrpdvEAJokicfH3XZLRVgL9GBtg3elZuB7GuUCl2O5S3g8EisiQ40q48tdXzio1FJXXaxw5u7qUaI11InwQe2MjPKTrBr3VV9hXFlzfDnNyO433BZw8Bup3YU5adhdr4SIBQhruh4(PU7PIdEaJCIdSGOn5Sv(0jk(iAdh0hZCefsJalga1aBXUWffsHtvA5XYlcPW(C99VVE85UKOaXSV7f1KGNX0ZPWBOVAwWLMRPpzGwn9fkhVr2CbmYitpUJZKjSNEIvSHB2HrphFXUzZDMIrfLAuH9PW4MQTwP9ccNIVNgE2aVLafUo3jLeU1aTjaSPE5qK41b3P)bVFc160SXtVnF68GyytqNuO))nGufGRe3SCUzNPMvG9TwLHpXV7G4SlXrSjBevuPaY88Wj7ubD1oltipCL5uBR8vQEwOuMqjMA9BArdqMpEbJz4nChMsE3narUNVrNxROuCjWRPhX3kDO7rcb(FTye(fRwlvMC8XPcoiYbNAsL9KwT)ha", "!EUI_TJ1HYnpkq4xL7b4kwDzYusV83CUy93MowcBZemObqPo5D)Gvijlxs963nTyTaFS73UFaBU)9Qe0vePIk48GDEVkePVTKy(Z0kgZ(zbwJnZYlbjmZtsliQJUjNvvqkYEVkgHlkeCLzg(EOJymIAbrs(8zFMt1hlXli2HgIkfkQMwpXi0urEf8lJDkxBq5GJ(u2rx8EvkssyN7mU)OSSrF0S3OB4)KFuYo2FEl3lzWopy3AnwoJOFz4mmSbLaafpFhmVnWIJTGfGkj6xDC57hvhxLm8Te5leNneyanFawPNGLVE2omaGBGn2ERG5piealWfJVo8wI29DWbzVxN71I2qG(drteQLlotrzJo)IZo50Swqw1m4vrEroG(j)bgOSoweQsroGHvkA(y9TmYXgJXwJ7ZO3Dhww0An0rj7vjX7JLwpifrZf8X07iMAJDGvwyg1QJYi3OHb8aVpaP048l7SctpbvINCubv)rrbzmHaswdQQ5IRTtnRhKN7KO94SjvtNQmJSeFKyd8pC0X9PJaR1AMi1VHh8sn)YSdefDgpdQImF4W81WX(lXXEdxf8qKPExlwSVzdakeoDJWXtyqKVgF6bguNtKxiUMBnLGwGVX8HI7z(k1(vMqJzUblXffu(mZjLqSifxpUeNBT4sdZmMoKkj5atgHAC(eyN(Qex2nAi6WrF9tVGeYlVcWhGEpgZsjktz2WAkyoUKyGnNkZzeiuMiKfez9sTHQZWE8b)CAcav7op26TaD3y5abtiVWm1HX7S(aNSTb23oGnHoS25bG7IL243ZZjyBytV6j0FB7z9KvT2FdDHhS4u)odW6sd6maljnSgO5y1Ho))yG0ucP(Je9CrH9RJUPKwpked2b7s2XOpjKlWmZ9KiAbWXHioEbXo1VILsQq(dLsrUcUgr8cVE03lS9wKvKfjOPuMMyKdWLlQscJPU3uGm0CPL5pPPdChIA0aJ4SBhxpJhEOwtvqMIRy6dR1TpIKkCDjvCpjvqFjLx8RrtfIGZE(ltsf2iPCes2)lQ2KOkCfrvq6kIQGnjQGSb1wIcq)r8mAU9XNizRmendqd(5KACEy11DqLurEERlD51DivrWp3vMS8knAsLG)kC19zesXZyDWl6A0I7)ekX41vIHpQs8PUDZl(pYR3CfIBrlg9)xV9N(1BzV(R3gIMWmoeJQmDc5ULj79U7zGNPf1stJmznI(7MhkcVJFiIBYV7JLNvWBEyVRa31kzZZZZ6AtkZ121XTnwECxVHaBwBT2WXR1X3X9B5YeOtT71xPf65qFDWkMtWm98tj0zZ1C)uq(O7xI6HkfxtKnZPR(8CdtjXuyVdAEI6miJ1k8hK2k8hmSv47bKGjKNb9qalXWfRwrpa6nW5Jg6BKv1QVLxxHev7xD2Dpqp1TGvHoY5IhtzS(oPFs3PtEREQwKZJo3UzJj4fhd7bJmvBvTFYWPhBlr020evQ0WW9AdShNpS)yoAfkuwnfUEABWGnL28wjT5TEAl4LL28IAzeV4U0wYwZBEowQpmXDWeN0ct8qaMu3sE0saVTucKgU9sGhp98qREAD6nyt0RXyF6nCD6fm9VuY0hL3vg7ijiyxRagoX6)lB)DJPhSDMU9MG)lD0(MplEvwloE7SgCl7Me(BKZ83eh1Ng3EbA)DhI3uy3hBFxZYpNSqCn3sAEWWTnjcoS)GL)Np)Rv08llK4R7)prl0IEesLJznpdelZnaX5bXMX6Epn8ecZ1pIkTrRU3fhy)wIlOvkBTPRZ4RPCJpn(sk)dcXL2gTfsYveztBfwO(A7CQFFkPIUxEoHRbxR5)oOD)CLpD9c43w3Kg0w3K22lqfNjYV8dGtEpel885cBB(qA7ABg7JyD(CWGhAoqXDwcqLZXCBbROIxywMZiwQPy2zlkfsDgOGYzuJd3fFp8Ba"];
    // Keep the four literal recovery strings discoverable by the custom layout editor.
    const fullProfile='!EUI_'+'Cb51AUUkmu4xPt6jm3m9EFs5AIrXOVHi8bHt9LFlGSRxz0VxQSwhFIhP2abg9e17SN4(Q4(gq(SQ15sLgDulQ6ms5fDb0a8n7QCTgWm9jEOsBmEIffD7OUX5aEneGzpCrvug5L6aNAUJI))wDaEOs0ovadvTmCPdpCqhmFf37GBf6Ge9kNMzSQaZsx7fCA7Fz9BVW5eAF1YYOhPErJP9KFdKEPtoS8kx2gJEAbAIwAy3Zew3tS7bS2gpb7Dc(U4eKQP(cCSIAxNpwQts0Ou9N(TmLQKz7diqrDYJCN)tzL6dEb4YdSo43EngGCgKYq)wQSjDyoY4s0HX9PWZTvVNZxw559OXa0)y7BkUkr7)B6fUgRM6u8vLdR(EQn4BRTjDJonVuIDz2ECc3rzrd8eSFjsMP5e)7sXTY1)fEak(vo1KWx0vb)uyxCAgv5BP4VfomjCOq9UKb)1p6kt435)xwDdWImmu5Gsk4dMF5QYvuqtTIliGzjZIwKEkLTazUs38mSkwCqP(tS2MbJv(24BR(ut1WvENpGuDzMgKtByQCFrSHtW(QA9AOrBKCgUuhkrvLF9pAFNR1BCDE8v58aSf1B7vjEIZPK2FIM6nZNInJJ2rwsRkPS5lV7laiOenvA2ZE6NRIjifiai6K5YSoeett6GrjOg4GbZGt00qW9tBIrvL4KCynNImhs77FAA6PhF(pD4pMsKElkC2FI4qhojsdjrToyIvrtRKMsR)JiIeswH)0L(5L4p9OFMb)m8)6redSCMmXimmhjXlxPXGojxv1iawbep7VAoVVv3Ew2kqYUxtdWAauhNKAniF868cbSKbzhRuGkpBsQXbmPk)jtQX(eb6q6yWX5vTIUpv(VdlWa4NlPv6LaKNZlBZ77n1MNbAAZBBy0VPnV9RAZ)p28w)9YM)zm5Tnm5dtsp9SJoy(BXA)FS2JFcR9ObRD3x2A3nyQ1od00ApAtJDVFTm2raGI6xRU6Rs9Q)Iz0B7)NDJ(0TYO37Fm6)nmeVFYNodZRh)1TKjUJdQWfKCnzCJsSPMC(jLiNnXsl9PT0uox8Ey6x8sy3WsmDIjNcX()AH4GFTqC4Vwio6xleh)RaI9reBB9RaMJtUOlRCHyAnRF)jlAgu0ZAAqrgOzqrFJOGgU625GJoj91pFCQNiS0ZeOZiIMEaC0D4t5V295dp9YXImJC98oY)E9y)mHc2zh5MHZFMa30ohLCCoSot9WVFNQpFqvdZdGica7Sv)EtcNj6KKW3)2gLSSjBfUNYJJ2ArrXLvvFJa9iEGhR37R3L1LHDjJinCZpRQnhnCmBULFsDvEzhqTZo4K0doh3QgrXziWPTwi5UY)DhpzW37lJT0QzExqvSfJjh7ru5(AOkGXKejUEmo8SmcVZ4qlVjgjgqrSeR4P)DBIR0DNUn0dkFcd0PiKZ)x9IEbGVU(2xdzriDPlJSd9vKMdAGrN1r69e948Y81z10b7A(36Q9e8SAPjAKSkLAwDy7jhlNbjLvaXFrAkS311KTFh5eoKs(B(zxG6Gw0GzvGVhwNSOAb5P)4QLO)Z8Yw0pmQ(RMzqLf9z11vTM08vZEXIScGF(p8iXJvYcyIVPa6saDLahWJBsxvnDGSGie1QjoYJboS6qC1yzdKTfimenzl6qrkWGYUt4Xrc2gV0OeZI3lI3zFbBv3RjN7MLfPCAtuJ(uwmfk1aWaYmG9qscjUygW7Bf6bgqS2Bcc6rEh48yX3wbU6kPJZyPG24OmmPQoBb4UR02ItyGwgNoo6jzSurLMd3xFe31Ya6PsMdZnyz7PLf5LceKfSgrw3hY6l6iv86QMUSI2uk4hHZVuvTMtkawHJfbCp8IfMvTUoRPBTOSlLDEQzqPCE(aYzLq8oyWpTKKC8feaZ4KKRavc1eIYLzfv9l)H0Q(fx)dF6SPP0K8JeDd6CR6UMfwl6Bjn7agm4pZJk8RJZFGZ3amGY)FHeQOpZljRVRcx1vySxsnoe)mF4ZeRfKvDlQR0IrtGd2s0Qw0Ntf9dN6bYAS5j3u112Fq11ESol7WHem8Ca3qenDZ0KkXnQn7gXsWqAB9c76m6QZH9DsYFuTHpbaqxLxuObc9pGJmpwOBCYp5U6grnsizf5Rk1CZ5LChOkwArl(E8NXKVrq5SdK0TpGWxpkVrxV40Lz1hSCfcTSQuqqDC11Fox0w13qXoKHBRBaNYn3B4vwv)PDqGE9NszUvshW4ZRAwNHEHx0d)4U6AKaWjKMYUKMsFj7LBldufRICABXH8wM18TuubAojuXS)ohoVTqFe84dXXXJJ3hvnghIEuIjNCqEszTOLZZW1oEoBW1HKFjiKlK2)NkT0gbEkSD8)EyvlfJg7)ImQT)MmQDGbJgUjNgYC6krPOjR4bnoGfVA8GJJ1twMZpE65)0xo9K09o6rP8iRO7ADHMm9oFDnS9Zi1ZiGuwXrXiCtJlQi1dUGmVbyOZ4YvS7eeky23VgVPPXf(U826IS7zVmRG6EWTgNzpIpMv1aSkxriaemlW9AUAvZY6sZ7keJ6N2beCTw)Xt44GtqDnBDD39WxkwHIM2ugzu6U)CF53MbhPKBDpDzW)Q6OhK9PRV5JznudJuLHqRLH)zz8MsBVieEeN)(EfIMUXeSDTa7EO8ULGDkMPw7ExEjeonhOQJYUuuGuvaAg2wPPrZ5(JH8OSfHWt3lJrwb)6JxlkhlS2I3y1AMgA1fo8Vd2L5ZpWkEpCtqt9(gbkTX(s(1s0Fqb5Dhp15W3ORn0TESfnORjlVGq3Qfl3urIid0UCgLBWMtsoYc0fXZ4k8ooRmBLOrkUxSC9(Bwpr8qPG7ODzGL0oQVJILSBiXrgvkKjWwZs)COW)Q0Rs1JL7ITlqNnur1byZgHfIFqkgvzJLQRlernSLudDdmA9boQvZimI9nKwXHsEPcf5EPQOgvv42euUf1ZhaW9Zaa4yTrhv1YPEHOSJlbLCOPSfgtp8Cop2bahIaC1aSpcWZiJs08BAoNaNX(y5bSdwAa7DLhGiXpIB)TzlwEuDEnQVOoTaiVNHODwPTSN7KY5FoP(v9Kc8M3F1vdwvyxqXXANs8sEERjhRF3pJmK3b(gY7Gqd5DqSzTw())HapKt)2lPLkhLjV20je80ehMDDwhLx7c8h6EiF(85TDOvRui39K6DL50hMG1h(mNmHitYfP44qNRxnK2aFtz5lleZZ0VTTiIcXfrvXClxfLDcKDTJnTRUdF27eqgoCX7bdqVORHlaJ7JTyzE3(v3XD32b1YzjXCtcIxQbC7e44zeMQj39DyjSugwHQr0m4p4K02g1c7qCQMSLywLADK0vdm03Cqg9Hdop9NMT3rinRn5BS6pQvpilnw7)ww3OL3isMxXBm(I(Ur8QxYhJeB(2iRZkffBt3X5Dw77oLBoHfRhuwkA2P(Tp0gmWlIOCjuQG4A8YeYUKUUtptz2uM2nCyl8Sh2cVXTGRg2rj52skmMVrGmABbctYNZ1a((saaQbsKSjqA)m6yHJL5Q2sQkGouCS4dfZBnHCIpT4AOxQTDPnG8uMqQtY)JoK3MlnZgGA2RZxSfOo6TafzbTIyrUt3fM61q0HffPx)dz3wD5)TafHgZeZYyUo3VxYZ2MXN8Y7CcO59zGhNXU4yQ32HN4WMQBFF9CTLEXIMQIcmPzO)AvYaPEybROUKohSvpe3ig7FPQuxo8hshGowm7ILMUzBr95zGwOU3cmJnayid7C2B2aGdnbSVYjxGuvz4l4XhAmEy92XAIp9922wBco)qdOCsIgq5mf1shQ(iYVa1uk5aqZeZytuuDRSP85BU5(eeEx5H82Xd12NyAiBXWxS8kT7Tu1DIvYMpCoCO13cqF8rZxh(7lZ7M3GzysvLwpwJkk3YAwj62UAlhBrMlBPJDhrSTxjKjASDz8mlRT7YSDhDbos0XmhJUDKhLnhde0vT7IFhF7XlQYcq1JpJb)Z4BWJfj713OA(UE6)osVklHzXJ0XM9W3HqBh4)FeQJ0VqD2Lha5MHrUUqiwY5kIA1Ck)AOCSGlnzgvuYBPt2UiuPKiA0)RSXPqyZ8vYoyzbdyCUt(21KX2XMi3JTIXIRirOr0WjYtBcq7zIgOOk(1jdTzEOcRiCuAvxwbpzn)Qo4EicriujSshdMpsd)efXhs70hBYQ1FFJV70pEYwDGSTAaoeQ3ROGQ3CUzDQVXBiluIk1oFbsTK4wbHccWUSNoXHpZeJo9JLepJyfVO4)P3DUTCb6BRb0dnHQVH7sFdqeDDw77y6NVt3QMUJfDxxTehDWD15YzrEGMC8Woi5eU3LgxCgUuOnTn5vn)qDt1Iwm6E922HFhBVH2aAyweI3xuNamhih40lNO9bqbjgU3f4prrkFYGna2C2lKR4rUi7LIRW7y8Ds72xWKYBQjvWgMuUBAszhSl2uEjOVNF)mP8uMuSaj9PmQ(hJkpdJk3idJk3N0OcpnYrvuzfxzRYxmwqLhNykInoXucppA(DZ6BAfVTVls)7GB)rK9w)Yq9VeSjBRk3bsD)ciU8B47KL)Y2I7)kwIbtTe9ErlXxl6MDWVMH3yfXNXw0)FcV9BE4T0Dp8wCYLfabvK3c1AWrzsXFGXz4hNIsmn8syK93r)XMOsSNvWvv1WPNNowkskfVuiR66QkidW5Jv7iLMeuja66k5jzi6L1qS9v4E9rTNMGTdFR069cv)DiWpMK6QBfn8A00ppRQbVssAVDvPOUAZIUTIgm8TIhl6gfcuPFJ1AdYcdnAUdEmnUF2qN9KAi(s6AeoNGEe)bMOw1TJ55ffBsKoHJENSn9Q5Zu0z4MDHiBTS3gfIR6qR2tazk)AoGJP8M2oC6nldCdzE8MZXIvurz849VvNxtfWYMvnv2Hu9uPgB6mvM5(KYmNNwgz(8BMkZMU7e)gr7(fOZkZ)fVOE0jNwL5hsWgn3a1GavIoYnGJfRc8JWwuGBd1)eP(llyhjawOuQWar(UJsQ0CylgJRWq1qahIaHIKXe2hvsXhhF6tfSXoKP1PDxxZkYEqHkmG99jXmtEiQDKc)IQo8DzI9rcU0OcuzsFcnLChl5sEx(vxLVOVO7EA3tNiCpplN9Xor)WN1eiqAcee2crrbFMXwqYxU4gzW7lHD(y6eCp3iWyBw7UUnwMlbLYasa9L5D8uEjmux1xKVezrc7ruGi(96C(PhDacQC4mYMTOYA6UF(eD(aTju64ejhkNaJyJpILlaH2CE9m4u6eTfHgjHQmbOo6mEhSEYzFp)YT263eODO1qlpC5NVv)UImxh)nqgQhePRhGDFctM6CX6C8AnWDGs0fDg)ajcAutn2QzZCp5NNdNQ1DYW8WwgBraUNbOA4U(To3oxpJX5B6WrRPnkvjFcd8dtAVoW9Y1ZjzudOrpjpzQrOxcyVVlv6152Rb(oTcpsLA(v1IYVEBvtXsCfaPW6apilrUdwF7X5TTWMlDSNV3AEm3eQgbDJmNwod)pIyUQo6BbPgyc8T8YJQQ(wBO69kRkcbjWpoSgz2SI(CzpLPUbY9seNsDnuV6TnXvoWQmhLDpW6AVtpQPa2wY3K4XzDlUMayZ3OddHyDS90yKq8s8GpJbc625zf)066QguKIewbENcJ83J)Fa';
    const key='cloudtouch.eui.thumb32.lastCopy';
    const dock=make('section','eui-copy'),note=make('div'),row=make('div','fg-row');
    dock.hidden=true;dock.setAttribute('aria-label','Right-thumb v32 codes');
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
        note.textContent=n?'Copied '+n+'/4 · Paste and activate in EUI':'Compact v32 · Paste once in EUI. Check for 5,601 characters before Continue.';
      }catch{
        note.textContent='Select all and copy the code below.';
        manual.value=code;manual.hidden=false;manual.focus?.();manual.select?.();
      }finally{busy=false;}
    }
    const start=action('Copy EUI compact · v32',()=>{
      if(profile!=='wow'||edit||busy)return;
      reset('eui-copy');panel.hidden=true;onOpen();dock.hidden=false;row.hidden=true;
      copyProfile(fullProfile);
    });
    start.setAttribute('aria-label','Copy EUI profile');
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
      start.hidden=profile!=='wow';start.disabled=edit;
      if(start.hidden||edit||!panel.hidden)dock.hidden=true;
    }
    return {start,render};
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
    const binding=i=>keys.includes(settings.thumbKeys?.[i])&&settings.thumbKeys[i].length===1?settings.thumbKeys[i]:(i<12?keys[i]:i===12?'F':'G');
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
        if(el.hidden||openPanel||!canControl()||edit||e.button!==0)return;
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
      const active=!openPanel&&settings.ctNative&&settings.ctBar&&!edit&&enabled&&visible&&panel?.hidden&&!nativeSurfaceMode();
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
      .use-row{position:absolute;display:flex;gap:5px;right:max(18%,env(safe-area-inset-right));top:max(50px,calc(39% - 49px));pointer-events:auto}
      .use-row[hidden],.use-result[hidden]{display:none!important}
      .use-result{position:absolute;right:0;bottom:100%;white-space:nowrap;font:600 12px system-ui;color:white;background:#15252bea;padding:4px 8px;border-radius:8px;pointer-events:none}
      .use-once{min-height:42px;pointer-events:auto;border:1px solid #bac6ca88;background:#212930e8;color:white;font:600 13px system-ui;padding:0 12px;border-radius:14px}
      .use-once[aria-pressed=true]{background:#31594f;border-color:#9ef4d8}
      .use-once[hidden]{display:none!important}
      .hold-ring{position:fixed;transform:translate(-50%,-50%) rotate(-90deg);width:64px;height:64px;z-index:30}
      .hold-ring,.hold-ring *{pointer-events:none!important}
      .hold-ring[hidden]{display:none!important}
      .right-click-marker{position:fixed;transform:translate(-50%,-50%);width:25px;height:25px;border:1.5px solid #fff;border-radius:50%;box-shadow:0 0 0 1px #111;z-index:35;pointer-events:none}
      .right-click-marker::after{content:"";position:absolute;left:50%;top:50%;width:4px;height:4px;background:white;border-radius:50%;transform:translate(-50%,-50%)}
      .right-click-marker[hidden]{display:none!important}
      .hold-ring circle:last-child{animation:bag-progress var(--hold-time) linear both}
      @keyframes bag-progress{from{stroke-dashoffset:100}to{stroke-dashoffset:0}}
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
      .utility-shade{inset:0;touch-action:none;z-index:20}
      .utility-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:5px;padding:7px;border-radius:20px;background:#26292bed;box-shadow:0 2px 9px #1b1c1d55}
      .utility-grid button{position:static;transform:none;width:var(--cell);height:var(--cell);background-color:#42474c80}
      .utility[hidden],.utility-shade[hidden]{display:none!important}
.hud{position:absolute;inset:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);pointer-events:none}
      .ctrl,.rune{pointer-events:auto;display:grid;place-items:center;padding:0;color:#f4d99a;border:2px solid #b38a45;border-radius:12px;background:radial-gradient(ellipse at 40% 25%,#4c4032,#211914 60%,#0b0907);box-shadow:inset 0 0 0 1px #2a1d0d,inset 0 0 0 3px #72502c,0 2px 5px #0009}
      .ctrl{position:absolute;transform:translate(-50%,-50%)}.ctrl.shortcut-label{font-size:10px;line-height:1.05;text-align:center;overflow-wrap:anywhere;padding:2px;box-sizing:border-box}.ctrl.held,.rune.on{color:#fff2bd;border-color:#f6d68b;box-shadow:inset 0 0 8px #aa752c,0 0 7px #f2bd5755;opacity:1!important}.stick{border-radius:50%;background:radial-gradient(circle,#34291d99 0 50%,#21160dbb 51% 65%,#594427b3 66% 69%,#17120da0 70%);display:grid;place-items:center}.knob{width:43%;height:43%;border-radius:50%;border:1px solid #b38a45;background:radial-gradient(circle at 35% 30%,#987e51,#44301c);display:grid;place-items:center;pointer-events:none;will-change:transform}.knob svg{width:70%;height:70%;opacity:.85}.swipe{border-radius:18px;border-style:dashed}.runes{position:absolute;top:max(5px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);display:flex;gap:4px;pointer-events:none}.rune{width:29px;height:29px;opacity:.78}.rune svg{width:58%;height:58%}.panel{position:absolute;z-index:4;top:45px;left:50%;transform:translateX(-50%);width:min(300px,90vw);max-height:calc(100% - 55px);overflow:auto;pointer-events:auto;background:linear-gradient(145deg,#30251b,#16110e);border:2px solid #b38a45;border-radius:10px;box-shadow:0 4px 18px #000b;color:#e9d9bb;padding:12px;touch-action:pan-y;font-size:12px}.panel h2{margin:0;font-family:Georgia,serif;color:#f4d99a;font-size:17px;letter-spacing:.5px}.panel label{display:block;margin:9px 0}.panel input[type=range]{display:block;width:100%;accent-color:#d5a954;touch-action:auto;margin:3px 0}.panel select{width:100%;background:#211910;color:#f4e0bd;border:1px solid #a37e42;border-radius:4px;padding:6px;touch-action:auto}.panel input[type=checkbox]{accent-color:#b38a45}.panel .line{display:flex;align-items:center;justify-content:space-between;gap:8px}.panel .line label{margin:5px 0}.panel .rune{width:34px;height:34px;flex-shrink:0}.panel details{border-top:1px solid #6b5133;margin-top:9px;padding-top:8px}.panel summary{cursor:pointer;color:#dbc28b}.panel .menu{background:#30251b;color:#f4d99a;border:1px solid #a37e42;border-radius:5px;padding:7px;touch-action:manipulation}.panel .hint{font-size:11px;line-height:1.4;color:#bfb198}.panel .status{font-size:11px;color:#e3c47d;line-height:1.4;white-space:pre-line;margin:7px 0}.menulabel{position:absolute;bottom:6%;font-size:9px;pointer-events:none}.hud.idle .ctrl:not(.held){opacity:.20!important}.editing .ctrl{outline:2px dashed #efcf7d;opacity:1!important}[hidden]{display:none!important}
      :host(.wow-simple) .ctrl.ct-action{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;border-radius:22%;font:700 13px/1 system-ui;background:#181611e8;overflow:hidden;opacity:max(.8,var(--normal-opacity))!important}
      :host(.wow-simple) .ctrl.ct-action,.panel .menu.ct-tile{border-radius:50%;color:#fff4cb;background:radial-gradient(at 38% 25%,var(--ember,#694434),#281811 80%);border:1.5px solid #d8ae6e;box-shadow:inset 0 0 0 2px #291909aa,0 1px 3px #000a;position:absolute}
      :host(.wow-simple) .ctrl.ct-action.ct-painted,.panel .menu.ct-tile.ct-painted{background:transparent;border:1px solid #dfb771a8;box-shadow:none;opacity:1!important;border-radius:50%;overflow:hidden}
      .ct-painted .spell-outline{width:65%;height:65%;position:absolute;top:17.5%;left:17.5%;pointer-events:none;opacity:var(--spell-alpha,.72);filter:drop-shadow(0 1px 1px black)}
      .ct-action.held .spell-outline{opacity:1}
      .eui-copy{position:absolute;pointer-events:auto;z-index:26;bottom:calc(6px + env(safe-area-inset-bottom));left:calc(8px + env(safe-area-inset-left));width:260px;padding:8px;background:#26292bf5;color:#fafafa;border:1px solid #a6abae;border-radius:14px;font:13px/1.35 system-ui;text-align:center}
      .eui-copy [hidden]{display:none!important}
      .finishing textarea,.eui-copy textarea{width:100%;font:16px monospace;user-select:text;-webkit-user-select:text;-webkit-touch-callout:default}
      .eui-copy button.menu[aria-label="Split codes"]{flex:2;font-size:14px}
      .eui-copy .fg-row{margin-top:6px}
      .eui-copy button.menu{margin:0;min-width:0;width:auto;height:44px;flex:1;padding:0;touch-action:manipulation;border:1px solid #85898e;border-radius:9px;font:600 17px system-ui;background:#40454b;color:white}
      .eui-copy button.menu.suggested{background:#f0f2f4;color:#202326}
      .eui-copy button:active{opacity:.7}
      .forever-guide{pointer-events:auto;position:absolute;z-index:9;top:calc(50px + env(safe-area-inset-top));left:calc(8px + env(safe-area-inset-left));width:min(326px,calc(100% - 16px - env(safe-area-inset-left) - env(safe-area-inset-right)));max-height:calc(100% - 58px - env(safe-area-inset-top) - env(safe-area-inset-bottom));overflow:auto;overscroll-behavior:contain;touch-action:pan-y;background:#171713fa;color:#fff4db;border:1px solid #ab8b52;border-radius:14px;padding:9px;font:14px/1.35 system-ui;overflow-wrap:anywhere;-webkit-text-size-adjust:100%;box-shadow:0 4px 14px #0008}
      @media(min-width:600px){.forever-guide:not(.fg-right){left:calc(9% + env(safe-area-inset-left))}}
      .forever-guide.fg-right{left:auto;right:calc(8px + env(safe-area-inset-right))}
      .forever-guide.fg-mini{width:auto;padding:3px}
      .fg-row{display:flex;gap:5px}
      .forever-guide button,.forever-guide select{touch-action:manipulation;min-width:0;min-height:42px;flex:1;background:#30291f;color:#ffe5ad;border:1px solid #876f48;border-radius:8px;font:600 14px system-ui;padding:5px}
      .forever-guide select{width:100%;display:block;margin:6px 0;font-size:16px;text-overflow:ellipsis}
      .forever-guide strong,.fg-info{display:block;color:#e8be72;font-size:12px;margin:4px 0}
      .forever-guide button:disabled{opacity:.45}
      .forever-guide>button{width:100%;margin-top:5px}
      .forever-guide .fg-row:last-child{margin-top:7px}
      .forever-guide .fg-row:last-child button:last-child{background:#edca83;color:#251a09}
      .panel .ct-edit>button{width:100%;margin:5px 0}
      .panel .ct-edit>.line{margin:4px 0 8px}
      .panel .ct-edit summary{min-height:40px;display:flex;align-items:center}
      .panel .ct-edit summary::before{content:'+';padding-right:8px}
      .panel .ct-edit[open]>summary::before,.panel .ct-edit details[open]>summary::before{content:'−'}
      .panel .ct-tile.is-selected{outline:2px solid #ffda86;outline-offset:1px}
      .panel .ct-edit input[type=text]{display:block;width:100%;background:#171510;color:white;border:1px solid #92754a;border-radius:6px;padding:7px;font-size:16px}
      .panel .ct-edit select{font-size:16px}
      .panel .ct-edit .line button{flex:1}
      .panel .ct-edit .ct-list{grid-template-columns:repeat(auto-fit,minmax(44px,1fr));gap:7px}
      .panel .ct-edit .ct-list button{max-width:62px;justify-self:center}
      @media(max-height:380px){.forever-guide{font-size:13px;padding:6px}.forever-guide select{margin:3px 0}}
      .panel .menu.ct-tile.ct-painted[aria-pressed=false]{opacity:.32!important}
      :host(.wow-simple) .ctrl.ct-action.ct-painted{border-color:transparent;background:radial-gradient(circle closest-side,#25363ba3 0%,#25363b83 84%,#deb875a6 86%,transparent 89%)}
      :host(.wow-simple) .ctrl.ct-action.ct-back:not(.held){opacity:.58!important}
      .editing .ct-action.ct-painted:not(.ct-back)::after{content:"−";background:#8c281b;color:white;position:absolute;top:4%;right:8%;border-radius:50%;width:15px;font:bold 15px/15px system-ui}
      .panel .ct-list{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:4px;padding:6px 0}
      .panel .ct-list .menu.ct-tile{position:relative;display:flex;justify-content:center;width:100%;aspect-ratio:1;min-height:0;padding:0;margin:0}
      .ct-tile[aria-pressed=false]{opacity:.32;filter:grayscale(1)}
      :host(.wow-simple) .ctrl.ct-action.held{border-color:white;box-shadow:inset 0 0 14px #ffe189,0 0 5px #ff9c42}
      .round-wow{border-radius:50%}.chatnotice{position:absolute;top:54px;left:50%;transform:translateX(-50%);width:min(430px,85vw);background:#211910ed;border:1px solid #b38a45;border-radius:7px;padding:10px;min-height:44px;color:#f4e0bd;font-size:14px;pointer-events:auto;z-index:5;line-height:1.35}.chatnotice button{background:#30251b;border:1px solid #b38a45;border-radius:5px;color:#f4d99a;padding:6px;margin:3px;touch-action:manipulation}.runes{z-index:7}:host(.wow-simple) .rune{width:38px;height:38px;opacity:.86}:host(.wow-simple) .runes{gap:6px}:host(.wow-simple) .panel{top:49px;width:min(365px,92vw);max-height:calc(100% - 57px);font-size:13px}:host(.wow-simple) .panel .menu{min-height:34px}:host(.wow-simple) .panel summary{padding:5px 0}.cameraGuide{position:fixed;pointer-events:none;border:2px dashed #e5ca89;background:#d5ad4320;color:#fff0c5;display:grid;place-items:center;font-size:14px;text-shadow:0 1px 3px black;z-index:3;border-radius:8px}
      :host(.wow-simple) .ctrl,:host(.wow-simple) .rune{background:#26292b;border:1.5px solid #e4e6e8;box-shadow:none;border-radius:50%;color:#fff}
      :host(.wow-simple) .ctrl.held,:host(.wow-simple) .rune.on{background:#5e676e;border-color:#ffffff;color:#ffffff;opacity:1!important;box-shadow:none}
      :host(.wow-simple) .stick{background:#26292b88;border:1.5px solid #cfd2d5}
      :host(.wow-simple) .knob{background:#606970;border:1px solid #cfd2d5;will-change:auto}
      :host(.wow-simple) button svg{filter:none}
      :host(.wow-simple) .runes>.rune{width:40px;height:40px;opacity:.78}
      :host(.wow-simple) .panel{top:52px;width:min(440px,92vw);max-height:calc(100% - 60px);background:#26292b;border:1px solid #a6abae;box-shadow:none}
      :host(.wow-simple) .panel .menu{min-height:40px}
      :host(.wow-simple) .panel .menu:not(.ct-tile),:host(.wow-simple) .panel :is(input,select,textarea),:host(.wow-simple) .forever-guide button,:host(.wow-simple) .forever-guide select{background:#393e42;color:#f5f5f2;border-color:#a6abae}
      :host(.wow-simple) .rune.toolbar-toggle::before,:host(.wow-simple) .forever-guide,:host(.wow-simple) .chatnotice{background:#26292be0;border-color:#cfd2d588;color:#f5f5f2}
      :host(.wow-simple) .ctrl.ct-action.held{background:#606970;border-color:#ffffff;box-shadow:inset 0 0 8px #cfd2d566}
      :host(.wow-simple) .ctrl.ct-action .spell-outline{filter:drop-shadow(0 1px 1px #1b1c1d)}
      :host(.wow-simple) .hud .ctrl.stick:is(.run-ready,.run-locked)::after{content:"";position:absolute;top:0;left:50%;transform:translate(-50%,-40%);width:24px;height:24px;border-radius:50%;background:#25292de8 url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='1.8'%3E%3Crect x='6' y='10' width='12' height='10' rx='2'/%3E%3Cpath d='M8 10V8a4 4 0 0 1 8 0v2m-4 4v3'/%3E%3C/svg%3E") center/20px no-repeat;pointer-events:none}
      :host(.wow-simple) .hud .ctrl.stick:is(.run-ready,.run-locked){opacity:1!important}
      :host(.wow-simple) .hud .ctrl.ct-quiet:not(.stick){background:transparent;border:0}
      :host(.wow-simple) .hud .ctrl.ct-quiet{background:none;border:0;color:#f1f3f5;box-shadow:none;border-radius:50%}
      :host(.wow-simple) .hud .ctrl.ct-quiet svg{width:64%;height:64%;stroke-width:1.25;opacity:.82;filter:drop-shadow(0 1px 1px #14171a)}
      :host(.wow-simple) .hud .ctrl.ct-quiet.ct-back svg{stroke-width:1.65}
      :host(.wow-simple) .hud .ctrl.ct-quiet.stick{background:#20252a18;border:1px solid #e3e7eb88}
      :host(.wow-simple) .hud .ct-quiet .knob{background:radial-gradient(circle,#e2e6e8ad 0 18%,transparent 21%);border:0;box-shadow:none}
      :host(.wow-simple) .hud .ct-quiet .knob svg{display:none}
      :host(.wow-simple) .hud .ctrl.ct-quiet:is(:active,.held){opacity:1!important;background:#30343855}
      :host(.wow-simple) .hud .ctrl.ct-quiet:is(:active,.held) svg{opacity:1}
      :host(.wow-simple) .hud>.utility{background:none;border:0;box-shadow:none}
      :host(.wow-simple) .hud>.utility svg{width:65%;height:65%;stroke:#edf0f2;opacity:.78;filter:drop-shadow(0 1px 1px #14171a)}
      :host(.wow-simple) .hud>.utility:is(:active,[aria-expanded=true],[aria-pressed=true]){background:#bccbd144;outline:1px solid #edf0f2}
      .slots{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:5px;margin:10px 0}
      :host(.wow-simple) .panel .slots button.menu{min-width:0;width:100%;padding:0;height:38px;border-radius:12px;background:#435961;color:white}
      :host(.wow-simple) .panel .slots button.menu[aria-pressed=false]{background:transparent;color:#a0aab0;text-decoration:line-through;border:1px dashed #899299}
      .context-hint{position:absolute;top:45px;left:50%;transform:translateX(-50%);color:#e4f5fa;background:#0c1722bf;border-radius:4px;padding:3px 7px;font-size:10px;pointer-events:none;white-space:nowrap;z-index:2}
      .panel .menu:disabled{opacity:.45}
      :host(.settings-open) .hud{visibility:hidden;pointer-events:none}:host(.settings-open.layout-preview) .hud{visibility:visible;pointer-events:none}
      :host(.wow-native-ui) .hud{display:none!important;pointer-events:none!important}.wow-ui-button{font-size:10px;font-weight:800}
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
      :host(.wow-simple) .hud:not(.editing) .ctrl.ct-quiet.stick:not(.moving){background:transparent;border-color:transparent}
      :host(.wow-simple) .hud .ctrl.ct-quiet.stick.moving{transition:none}
      :host(.wow-simple) .hud .ctrl.ct-quiet.stick.run-locked::after{top:27%;width:19px;height:19px;background-size:16px;transform:translate(-50%,-50%)}
      .resume-input,.zone-tools{position:absolute;top:max(5px,env(safe-area-inset-top));pointer-events:auto;color:#f2f5f6;background:#222c32ed;border:1px solid #83919a88;z-index:12;border-radius:14px;font-size:13px}
      .resume-input{left:calc(50% + 28px);min-height:40px;padding:0 10px}
      .zone-tools{left:50%;transform:translateX(-50%);display:flex;gap:5px;align-items:center;padding:4px;max-width:96vw;flex-wrap:wrap}
      .zone-tools button.menu{width:auto;min-width:40px;padding:6px;min-height:40px;background:#435158;color:white;border-radius:10px;border:0;font-size:14px}
      .hud .ctrl[hidden],.zone-tools[hidden],.resume-input[hidden],.thumb-zone[hidden]{display:none!important}
      :host(.zones-open) .runes,:host(.zones-open) .ctrl{display:none!important}
      :host(.zones-open) .hud{pointer-events:auto;touch-action:none}
      :host(.zones-open) .thumb-zone{touch-action:none}
      .thumb-zone.guide.chosen::before{border:2px solid #a6eed8;background:#34645499}
    `;sh.append(css);hud=make('div','hud');sh.append(hud);allConfig.forEach(makeControl);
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
      if(keyOwners.has(key))switchPanel(wasOpen===key||key==='Escape'&&wasOpen?'':key);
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
      ['Social','O','M6 12A5 5 0 1 1 16 12A5 5 0 1 1 6 12ZM2 26Q3 19 11 19T20 26ZM20 8A5 5 0 1 1 21 17M22 20Q29 20 30 26H24'],
      ['Open game menu','Escape','M13 3H19L20 7L24 9L28 9L30 14L27 17L27 21L23 26L19 25L17 29H12L10 25L6 24L3 19L6 15L4 11L8 7L12 8ZM11 16A5 5 0 1 1 21 16A5 5 0 1 1 11 16Z']
    ])grid.append(utility(label,path,()=>{if(!shade.hidden)shortcut(key);}));
    shade.append(grid);hud.append(bag,menu,shade);
    for(const type of ['touchstart','click'])shade.addEventListener(type,ev=>{
      if(ev.target!==shade)return;
      ev.preventDefault();ev.stopPropagation();closeUtilities();
    },{passive:false});
    const resume=iconButton('grid','Resume controls',()=>switchPanel(''));
    resume.className='resume-input';resume.setAttribute('aria-label','Resume controls');
    sh.append(resume);
    useButton=iconButton('grid','Toggle right-click for items',()=>{
      wowHoldBridge.cancel();
      if(!itemContext()&&tradeOffer)switchPanel('T');
      armUse(!rightMode);
    });
    useResult=make('div','use-result');useResult.setAttribute('role','status');useResult.setAttribute('aria-label','Inventory input status');
    const useRow=make('div','use-row');useRow.hidden=true;
    useButton.className='use-once';useButton.hidden=true;
    armUse(false);useRow.append(useButton,useResult);sh.append(useRow);
    const thumb=createThumbZones(hud,sh,sync,()=>{controls.thumbGuide.checked=false;});
    syncUtilities=()=>{
      useRow.hidden=useButton.hidden=toolbarExpanded||!(itemContext()||tradeOffer)||!visible||edit||!panel?.hidden||!enabled||settings.wowHoldEnabled===false;
      thumb.render();
      bag.setAttribute('aria-pressed',String(openPanel==='B'));
      resume.hidden=toolbarExpanded||!openPanel||!visible||edit||!panel?.hidden||!enabled;
      resume.textContent=openPanel==='B'?'Inventory · Resume controls':openPanel==='T'?'Item interaction · Resume controls':'Resume controls';
      bag.hidden=menu.hidden=!(profile==='wow'&&settings.ctNative&&settings.ctBar&&settings.ctUtilities&&enabled&&visible&&!edit&&panel?.hidden);
      if(bag.hidden){closeUtilities();return;}
      const r=hud.getBoundingClientRect(),scale=Math.min(innerWidth/1360,innerHeight/640);
      const x=innerWidth/2-(r.left||0),y=innerHeight/2+280*scale-(r.top||0);
      const side=Math.min(60*scale,Math.max(30,52*scale)),cell=Math.max(44,side);
      for(const [button,col] of [[bag,-142],[menu,-86]]){
        Object.assign(button.style,{left:(x+col*scale)+'px',top:y+'px',width:side+'px',height:side+'px'});
      }
      grid.style.setProperty('--cell',cell+'px');
      grid.style.left=Math.max(0,Math.min(r.width-4*cell-29,x-86*scale-2*cell-14))+'px';
      grid.style.top=Math.max(0,y-side/2-2*cell-27)+'px';
    };
    const bar=make('div','runes toolbar-collapsed');
    let toolbarExpanded=false;
    const toolbarToggle=iconButton('down','Show Cloud Touch toolbar',()=>{toolbarExpanded=!toolbarExpanded;syncToolbar();});
    toolbarToggle.classList.add('toolbar-toggle');
    function syncToolbar(){if(toolbarExpanded)armUse(false);useRow.hidden=useButton.hidden=toolbarExpanded||!(itemContext()||tradeOffer)||!visible||edit||!panel?.hidden||!enabled||settings.wowHoldEnabled===false;setToolbarExpanded(bar,toolbarToggle,toolbarExpanded);resume.hidden=toolbarExpanded||!openPanel||!visible||edit||!panel?.hidden||!enabled;modeHint.hidden=visible||!panel.hidden||!toolbarExpanded;}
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
    holdRing=make('div','hold-ring');holdRing.hidden=true;
    rightMarker=make('div','right-click-marker');rightMarker.hidden=true;rightMarker.setAttribute('aria-hidden','true');sh.append(rightMarker);
    holdRing.setAttribute('aria-hidden','true');sh.append(holdRing);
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
    bar.append(power,eye,gear);bar.append(toolbarToggle);sh.append(bar);
    panel=make('div','panel');panel.hidden=true;const head=make('div','line');head.append(make('h2','','Touch controls · v1.1.244'),iconButton('close','Close settings',()=>{panel.hidden=true;sync();}));panel.append(head);status=make('div','status');panel.append(status);

    const euiCopy=createEuiCopy(sh,sync);panel.append(euiCopy.start);
    // EUI replaces the entire font table on import and omits the fixed tooltip anchor.
    const finishCommands={
      questEdge:'/run local e=EllesmereUI local d=e.GetFontsDB() local m=d.moduleFonts or {} d.moduleFonts=m local q=e.GetModuleFontEntry("questTracker") if not q then q={folder="EllesmereUIQuestTracker"} m[#m+1]=q end q.outline="thick"',
      bagTip:'/run if not CTBagTip then CTBagTip=1 GameTooltip:HookScript("OnShow",function(t)local o=t:GetOwner() if o and o.GetBagID and not InCombatLockdown() then t:ClearAllPoints() t:SetPoint("TOPLEFT",UIParent,"TOPLEFT",16,-245) end end) end',
      flightLayout:'/run local d=EllesmereUIDB local p=EllesmereUI.GetActiveProfileData() if p then p.shardTransferPos={centerX=-290,centerY=291} end d.flightTimer=d.flightTimer or {} d.flightTimer.pos={point="CENTER",relPoint="CENTER",x=-290,y=235} d.flightTimer.width=230',
      worldTip:'/run local p=EllesmereUI.GetActiveProfileData() if p then p.tooltipFixedPos={centerX=485,centerY=-35} EllesmereUIDB.tooltipFontScale=.9 end'
    };
    const finishing=make('details','finishing');
    finishing.append(make('summary','','EUI finishing touches'),
      make('p','','Copy one command at a time. Outside combat, paste into WoW chat, review and press Enter. Run /reload after the quest, world tooltip or flight timer changes, before applying bag comparisons.'));
    const finishStatus=make('p'),manualCommand=make('textarea');
    finishStatus.setAttribute('role','status');manualCommand.setAttribute('aria-label','WoW chat command');
    manualCommand.readOnly=true;manualCommand.rows=4;manualCommand.hidden=true;
    for(const [key,title,hint] of [
      ['questEdge','Copy quest outline','Thicker quest tracker text across profiles sharing EUI fonts.'],
      ['worldTip','Copy world tooltip position','Smaller fixed tooltips on the right (90% text scale). Requires EUI custom tooltips with Anchor to Cursor off.'],
      ['flightLayout','Copy upper timer positions','Align world refresh and flight timers beside chat, above aura reminders. Learned flight times are preserved.'],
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
    const versionButton=action('Copy installed version',async()=>{
      try{await navigator.clipboard.writeText('Cloud Touch WoW '+version);versionButton.textContent='Copied · paste in the WoW app';}
      catch{versionButton.textContent='Installed version '+version;}
    });
    panel.append(versionButton);

    const controls={};const sliderReadouts=new Map();
    function slider(label,k,min,max,step,host=panel){const l=make('label','',label);const i=make('input');i.type='range';i.min=min;i.max=max;i.step=step;i.value=settings[k];i.setAttribute('aria-label',label);const readout=make('span','','');const refresh=()=>{readout.textContent=i.value;i.setAttribute('aria-valuetext',i.value);};sliderReadouts.set(k,refresh);refresh();i.addEventListener('input',()=>{refresh();settings[k]=Number(i.value);if(k==='swipeGain')settings.sensitivity=settings.swipeGain;if(['size','opacity','wowMoveSize','wowJumpSize','cpDriveStickSize','cpWheelOpacity','cpWheelVisualScale','cpCombinedHeight','cpCombinedWidth'].includes(k))layout();});i.addEventListener('change',save);l.append(readout,i);host.append(l);controls[k]=i;}
    slider('Control size','size',.65,1.4,.05);slider('Control opacity','opacity',.2,1,.05);
    function select(label,k,values,host=panel){const l=make('label','',label);const e=make('select');e.setAttribute('aria-label',label);for(const [value,text] of values){const o=make('option','',text);o.value=value;e.append(o);}e.value=settings[k];e.addEventListener('change',()=>{reset();settings[k]=e.value;save();layout();sync();});l.append(e);host.append(l);controls[k]=e;}
    const editRow=make('div','line');const editButton=iconButton('edit','Move controls',()=>{if(wowNativeUi())setWowUiMode(false);reset();edit=!edit;visible=true;hud.hidden=false;hud.classList.toggle('editing',edit);panel.hidden=true;sync();});const resetButton=iconButton('reset','Reset control positions',()=>{if(!confirm('Reset all control positions and sizes?'))return;reset();settings.positions={};settings.controlScales={};save();layout();});const editLabel=make('span','','Move / reset layout');editRow.append(editLabel,editButton,resetButton);panel.append(editRow);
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
    check('Hold to right-click','wowHoldEnabled',touch);
    slider('Inventory hold (ms)','wowHoldMs',450,1000,50,advanced);
    slider('Hold tolerance (px)','wowHoldTravel',8,20,1,advanced);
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
    const runHelp=make('p','','Push past the top edge for 0.32 s. Lift when the lock appears. Drag sideways to steer. Tap or pull down to stop.');
    wowSettings.append(runHelp);
    check('Steer while running','wowSteerRun',wowSettings);
    check('Show Interact','wowInteract',wowSettings);
    select('Interact controller button','wowInteractBinding',[['2','X'],['3','Y'],['1','B'],['11','RS click'],['10','LS click'],['4','LB'],['5','RB'],['12','D-pad up'],['13','D-pad down'],['14','D-pad left'],['15','D-pad right']],wowSettings);
    check('Fade idle controls','fadeControls',wowSettings);
    check('Left-handed layout','leftHanded',wowSettings);

    sh.append(panel);document.body.append(root);
    visible=true;hud.hidden=false;layout();

    const done=iconButton('check','Finish editing',()=>{reset();edit=false;toolbarExpanded=false;hud.classList.remove('editing');layout();sync();});done.classList.add('toolbar-done');done.hidden=true;bar.append(done);
    function sync(){pip.hidden=edit||!panel.hidden||!visible;euiCopy.render();syncUtilities();controls.ctUtilities.parentElement.hidden=!(profile==='wow'&&settings.ctNative&&settings.ctBar);for(const refresh of sliderReadouts.values())refresh();refreshScaleEditor();root.classList.toggle('wow-native-ui',wowNativeUi());root.classList.toggle('cp-fade-extras',isCyber()&&settings.cpFadeExtras);syncToolbar();modeHint.textContent='Native touch · tap eye to resume';root.classList.toggle('settings-open',!panel.hidden);root.classList.toggle('cyber-simple',isCyber());
      const wow=isWoW(),nativeLook=wow&&settings.cameraMode==='native';
      thumbGroup.hidden=!(profile==='wow'&&settings.ctNative&&settings.ctBar);wowSettings.hidden=!wow;
      controls.cameraMode.parentElement.hidden=!wow;
      controls.screenTurnGain.parentElement.hidden=profile!=='wow'||settings.cameraMode!=='screen';
      controls.swipeGain.parentElement.hidden=controls.invertY.parentElement.hidden=nativeLook;

      controls.wowHoldEnabled.parentElement.hidden=!wow;
      controls.wowHoldMs.parentElement.hidden=controls.wowHoldTravel.parentElement.hidden=!wow||!settings.wowHoldEnabled;clickCal.hidden=!wow||!settings.wowHoldEnabled;
      controls.wowInteractBinding.parentElement.hidden=!settings.wowInteract;
      runHelp.hidden=profile!=='wow'||!settings.autoRunButton;
      controls.wowSteerRun.parentElement.hidden=!settings.autoRunButton;
      if(!fadingEnabled()||edit||!visible){hud.classList.remove('idle');clearTimeout(fadeTimer);fadeTimer=null;}power.classList.toggle('on',enabled);setIcon(power,'power',enabled?'Disconnect controller':'Connect controller');setIcon(eye,visible?'eye':'hidden',visible?'Native mouse / touch mode':'Resume gameplay controls');eye.setAttribute('aria-pressed',String(!visible));gear.classList.toggle('on',!panel.hidden);done.hidden=!edit;power.hidden=isCyber()&&enabled;root.classList.toggle('wow-simple',isWoW());update();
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
