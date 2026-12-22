// ==UserScript==
// @name         Cloud Touch — WoW / FPS / Action RPG
// @namespace    local.wow.touch
// @version      1.1.220
// @description  Manual touch controller for WoW Forever, WoW Retail and Cyberpunk 2077 on GeForce NOW.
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
  function createWowHoldBridge(clock,eligible,log,schedule=setTimeout,unschedule=clearTimeout,holdMs=()=>650,holdTravel=()=>12){
    const MIN_HOLD=650,MAX_HOLD=5000,TRAVEL=12,RELEASE_WINDOW=300,CLICK_MS=100,HOLD_STABLE_MS=350;
    let g=null,pending=null,leftDrag=null;const travel=()=>Math.max(8,Math.min(20,Number(holdTravel())||TRAVEL));
    function releaseRight(reason){
      const p=pending;if(!p)return;pending=null;unschedule(p.timer);
      let up=false;const elapsed=Math.max(0,clock()-p.at);
      try{stampRightPacket(p.up,Math.max(.001,elapsed)+p.lag);p.send(p.up);up=true;}
      catch(_){try{p.send(p.up);up=true;}catch(_){}}
      log('direct-right-click',p.x,p.y,{downAccepted:true,upAccepted:up,replacedNativeLeft:true,pulseMs:Math.round(elapsed),releaseReason:reason,freshTimestamps:true});
    }
    function clearGesture(reason,restore=false){
      const h=g;g=null;if(!h)return;
      if(h.timer!==null)unschedule(h.timer);
      if(h.down){
        let restored=false;
        if(restore)try{h.send(h.down);restored=true;if(h.earlyUp)h.send(h.earlyUp);}catch(_){}
        log(restore?'native-left-restored':'native-left-discarded',h.x,h.y,{reason,restored});
      }
    }
    function releaseLeftDrag(reason){const d=leftDrag;if(!d)return;leftDrag=null;unschedule(d.timer);let sent=false;try{stampRightPacket(d.up,Math.max(0,clock()-d.upAt));d.send(d.up);sent=true;}catch(_){try{d.send(d.up);sent=true;}catch(_){}}log('native-left-drag-end',d.x,d.y,{reason,upAccepted:sent});}
    function cancel(){clearGesture('cancel');releaseRight('cancel');releaseLeftDrag('cancel');}
    function drag(){const h=g;if(!h?.down||!h.earlyUp||h.released!==null){clearGesture('drag',true);return;}
      // If the client already produced a full click pair, restore the down now,
      // but keep its up until the actual finger release so the drag stays held.
      g=null;unschedule(h.timer);try{h.send(h.down);}catch(_){return;}
      leftDrag={id:h.id,dc:h.dc,send:h.send,up:h.earlyUp,upAt:h.earlyUpAt,x:h.x,y:h.y,timer:null};
      leftDrag.timer=schedule(()=>releaseLeftDrag('timeout'),30000);log('native-left-drag-start',h.x,h.y,{});
    }
    function protectCamera(x,y){return !!g&&g.released===null&&eligible()&&clock()-g.at>=HOLD_STABLE_MS&&Math.hypot(x-g.x,y-g.y)<=travel();}
    function begin(id,x,y,bounds){
      cancel();if(!eligible()||!bounds||![x,y,bounds.left,bounds.top,bounds.width,bounds.height].every(Number.isFinite)||bounds.width<=0||bounds.height<=0)return;
      g={id,x,y,lastX:x,lastY:y,at:clock(),bounds:{left:bounds.left,top:bounds.top,width:bounds.width,height:bounds.height},dc:null,position:false,down:null,send:null,released:null,timer:null};
      const h=g;h.timer=schedule(()=>{if(g===h)clearGesture('hold-timeout',false);},MAX_HOLD+RELEASE_WINDOW);
    }
    function move(id,x,y){if(!g||g.id!==id)return;if(!Number.isFinite(x)||!Number.isFinite(y)){cancel();return;}if(Math.hypot(x-g.x,y-g.y)>travel())drag();else{g.lastX=x;g.lastY=y;}}
    function end(id,x,y,normal=true){
      if(leftDrag?.id===id){releaseLeftDrag(normal?'touchend':'cancel');return;}
      if(!g||g.id!==id||g.released!==null)return;move(id,x,y);if(leftDrag?.id===id){releaseLeftDrag(normal?'touchend':'cancel');return;}if(!g)return;
      const age=clock()-g.at;
      if(!normal||!eligible()){cancel();return;}
      if(age<Math.max(450,Math.min(1000,Number(holdMs())||MIN_HOLD))||age>MAX_HOLD){clearGesture('ordinary-release',true);return;}
      g.released=clock();const h=g;unschedule(h.timer);h.timer=schedule(()=>{if(g===h)clearGesture('release-window-timeout',false);},RELEASE_WINDOW+1);log('direct-hold-ready',g.x,g.y,{durationMs:Math.round(age)});
      if(h.earlyUp){const up=h.earlyUp,lag=Math.max(0,clock()-h.earlyUpAt);h.earlyUp=null;if(!finishRight(h,up,h.send,lag)){try{h.send(up);}catch(_){}}}
    }
    // Returns true only when the caller must suppress the native send.
    function observe(dc,frame,data,send){
      if(leftDrag&&leftDrag.dc===dc&&frame?.button===1&&frame.kind==='mouse-up'){const bytes=ArrayBuffer.isView(data)?new Uint8Array(data.buffer,data.byteOffset,data.byteLength):new Uint8Array(data);leftDrag.up=bytes.slice();leftDrag.upAt=clock();leftDrag.send=send;return true;}
      if(!g)return false;
      const now=clock();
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
      const pair=makeRightClickPair(data);if(!pair){clearGesture('invalid-template',true);return false;}
      const at=clock();
      // Prepare both frames before changing native input state. If down fails,
      // restore the original native down and allow the original up.
      try{send(stampRightPacket(pair[0],lag));}
      catch(_){clearGesture('right-down-failed',true);return false;}
      g=null;unschedule(h.timer);
      pending={up:pair[1],send,at,lag,x:h.x,y:h.y,timer:null};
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
  const key = 'wow-touch-settings-v7';
  const defaults = {thumbMs:500,thumbTravel:36,thumbX:0,thumbY:0,thumbScale:1,ctUtilities:true,size:1,opacity:.55,axisMode:'snapshot',positions:{},appearance:{},cameraMode:'screen',cameraOrigin:'floating',moveOrigin:'floating',sensitivity:2.2,swipeGain:2.2,swipeStop:50,swipeJitter:.7,deadzone:.06,curve:'linear',moveCurve:'linear',moveTravel:.34,invertX:false,invertY:false,isolateSticks:true,adaptiveCamera:true,lightweight:false,autoRunButton:true,leftHanded:false,fadeControls:false,verticalRatio:.8,wowSwipeThreshold:4,wowHoldMs:650,wowHoldEnabled:true,wowTargetControls:false,wowAbilityModifiers:false,wowModifierToggle:false,wowHoldTravel:12,wowMouseSlop:8,wowMoveSize:1,wowJumpSize:1,wowSteerRun:false,wowPrecision:true,wowHorizontalAssist:true,wowStrictCamera:false,wowInteract:true,wowInteractBinding:"2",wowLayoutPreset:"original",cpPrecision:true,cpStrict:true,cpThreshold:3,cpStop:45,cpAimScale:.70,cpTurnBoost:1.2,cpAimToggle:true,cpScanToggle:true,cpDragLook:true,cpSprintBoundary:true,cpDoubleTap:260,cpDoubleTapFire:true,cpMoveZone:.43,cpTapDistance:100,cpRadialTravel:65,cpFireAlways:false,minimumTapMs:0,cpSteering:1.65,cpSteerTravel:0.65,cpSteerDead:0.035,cpSteerComp:0,cpSteerAdaptive:true,cpWheelFilter:false,cpWheelResponse:.10,cpWheelOuterBoost:0,cpWheelReturnMs:120,cpWheelOpacity:0,cpWheelVisualScale:1,cpCombinedDead:.08,cpCombinedHeight:1,cpCombinedWidth:1,cpPedalCurve:1,cpBrakeCurve:.8,cpBrakeTravel:.75,cpBrakeDead:.04,cpHipGain:.85,cpHorizontalAssist:true,cpHipStop:25,cpHudQuiet:false,cpFadeExtras:false,cpExitSwitch:false,cpDriveStickSize:2,cpPromptLabels:true};
  let settings={...defaults};
  try {
    const old=JSON.parse(localStorage.getItem('wow-touch-settings-v6')||localStorage.getItem('wow-touch-settings-v5')||'{}');
    const current=JSON.parse(localStorage.getItem(key)||'null');
    // Preserve working controller transport, inversion, and sensitivity; start with clean layout.
    if(current)settings={...defaults,...current};
    else for(const k of ['axisMode','invertX','invertY','isolateSticks','swipeGain','sensitivity'])if(old[k]!==undefined)settings[k]=old[k];
  }catch(_){}
  delete settings.autoResume; delete settings.keepScreenAwake; delete settings.holdMs; delete settings.mouseOffsetX; delete settings.mouseOffsetY; delete settings.mouseTransport;
  delete settings.interactButton; for(const k of ["wowWheelEnabled","wowChatBindingReady","wowChatNativeAuto","cpTiltRange","cpTiltDead","cpTiltInvert"])delete settings[k];
  for(const k of ["abilityStrip","directShortcuts","targetButton","direct101"])delete settings[k];
  // Preserve custom Interact position on future launches.
  if(!settings.mobile100){settings.swipeGain=Math.max(2.2,Number(settings.swipeGain)||0);settings.sensitivity=settings.swipeGain;settings.mobile100=true;}
  settings.swipeGain=Math.max(.4,Math.min(4,Number(settings.swipeGain)||2.2));
  settings.sensitivity=settings.swipeGain;
  if(!['screen','swipe','joystick','native'].includes(settings.cameraMode))settings.cameraMode='screen';
  if(!['snapshot','fresh','live'].includes(settings.axisMode)) settings.axisMode='snapshot';
  const profileKey='cloud-touch-profile-v110';
  const profiles=['wow','cyberpunk','cyberdrive','wowretail'];
  let profile='wow', extras=false, menuMode=false, compactBar=true, contextMode='gameplay', menuNavMode='dialogue';
  const isWowProfile=p=>p==='wow'||p==='wowretail';
  const isWoW=()=>isWowProfile(profile);
  const isCyber=()=>profile==='cyberpunk'||profile==='cyberdrive';
  let sprintTimer=null,wowUiMode=false;
  try { const p=localStorage.getItem(profileKey);if(profiles.includes(p))profile=p; }catch(_){}
  const profileStore=p=>p==='wow'?key:'cloud-touch-settings-v110-'+p;
  // Positions are the exact normalized coordinates approved in Layout Studio.
  const studioPositions={
    cyberdrive:{move:[14.34,75.9],cd_exit:[84.81,62.76],cd_horn:[93.59,14.77],cd_radio:[94.04,31.76],cd_view:[30.94,6],cd_menu:[69,6],cd_camera:[93.23,67.91]},
    cyberpunk:{cp_aim:[75.73,54.71],cp_scan:[77.44,6],cp_gadget:[92.37,21.89],cp_weapon:[92.24,39.42],cp_heal:[21.83,44.58],cp_menu:[69.77,6],cp_view:[32.4,6],cp_down:[16.35,56.08],cp_left:[9.94,45.21],cp_right:[14.49,32.49]}
  };
  const studioDrivingSizing={size:1,cpDriveStickSize:2};
  const studioConfig=(p,rows)=>rows.map(([id,code,label,x,y,...rest])=>{
    const pos=studioPositions[p][id]||[x,y];
    return [id,code,label,...pos,...rest];
  });
  const profileDefaults=p=>({...defaults,positions:{},appearance:{},swipeGain:['starfield','cyberpunk','cyberdrive'].includes(p)?1.4:2.2,sensitivity:['starfield','cyberpunk','cyberdrive'].includes(p)?1.4:2.2,autoRunButton:isWowProfile(p),...(p==='cyberdrive'?studioDrivingSizing:{}),...(p==='witcher'?{opacity:.42,wtPrecision:true,wtThreshold:4,wtStop:32,wtVertical:.75,wtMoveTravel:.48,wtDragLook:true,wtStrict:true}:{} )});
  function removeZones(next){
    const obsolete=['cpPhysicalAction','protectUI','wowBottomZone','wowRightZone','wowTopZone','wowCustomZones','wowZones','wowCameraRegion','nativePriority121'];
    for(const k of obsolete)delete next[k];
    if(next.wowLayoutBackup&&typeof next.wowLayoutBackup==='object')for(const k of obsolete)delete next.wowLayoutBackup[k];
    return next;
  }
  function sanitizePositions(next){if(!next.controlScales||typeof next.controlScales!=='object'||Array.isArray(next.controlScales))next.controlScales={};else next.controlScales=Object.fromEntries(Object.entries(next.controlScales).filter(([id,v])=>typeof v==='number'&&Number.isFinite(v)&&v>=.6&&v<=1.6));next.opacity=typeof next.opacity==='number'&&Number.isFinite(next.opacity)?Math.max(.2,Math.min(1,next.opacity)):.55;next.size=typeof next.size==='number'&&Number.isFinite(next.size)?Math.max(.65,Math.min(1.4,next.size)):1;if(!next.positions||typeof next.positions!=='object'||Array.isArray(next.positions))next.positions={};else next.positions=Object.fromEntries(Object.entries(next.positions).filter(([id,v])=>Array.isArray(v)&&v.length===2&&v.every(Number.isFinite)));return next;}
  function upgradeWoW(next){
    sanitizePositions(next);
    // Native left-drag must reach the streamed game; retain explicitly selected pads.
    if(!next.wowNativeLeftDrag190){if(next.cameraMode==='screen')next.cameraMode='native';next.wowNativeLeftDrag190=true;}
    if(!next.positions||typeof next.positions!=='object'||Array.isArray(next.positions))next.positions={};
    removeZones(next);
    if(!next.fastTouch114){
      if(Number(next.wowSwipeThreshold)===10)next.wowSwipeThreshold=6;
      if(Number(next.swipeStop)===50)next.swipeStop=35;
      next.fastTouch114=true;
    }
    // Restore motion-only swipe capture used before full-lifecycle isolation.
    // Preserve the user's ability to opt back into strict mode after migration.
    if(!next.wowLegacySwipe124){next.wowStrictCamera=false;next.wowLegacySwipe124=true;}
    if(!next.noZones125){next.wowStrictCamera=false;if(Number(next.wowSwipeThreshold)===6)next.wowSwipeThreshold=4;next.noZones125=true;}
    return next;
  }
  upgradeWoW(settings);
  const initialWoW=settings;
  // Personal calibration build: reversible one-time steering-only migration.
  const gameSteering153={cpSteerTravel:1.50,cpSteering:1.85,cpSteerDead:.015,cpSteerComp:0,cpWheelFilter:false,cpWheelResponse:.05,cpWheelOuterBoost:.20};
  function applyGameSteering(target){if(!target.cpGameTunePrevious){target.cpGameTunePrevious=Object.fromEntries(Object.keys(gameSteering153).map(k=>[k,target[k]]));}Object.assign(target,gameSteering153);target.cpGameTune153=true;}
  function restoreGameSteering(target){if(!target.cpGameTunePrevious)return false;for(const k of Object.keys(gameSteering153)){if(Object.prototype.hasOwnProperty.call(target.cpGameTunePrevious,k))target[k]=target.cpGameTunePrevious[k];}delete target.cpGameTunePrevious;target.cpGameTune153=true;return true;}
  // Retail gets an independent copy of the proven Forever touch calibration on
  // first use, not a shared settings object or shared localStorage key.
  function retailDefaults(){
    let source=initialWoW;try{const saved=JSON.parse(localStorage.getItem(key)||'null');if(saved&&typeof saved==='object')source={...initialWoW,...saved};}catch(_){}
    const result=profileDefaults('wowretail');
    for(const k of ['size','opacity','axisMode','cameraMode','cameraOrigin','moveOrigin','swipeGain','sensitivity','swipeStop','swipeJitter','deadzone','curve','moveCurve','invertX','invertY','isolateSticks','adaptiveCamera','lightweight','leftHanded','fadeControls','verticalRatio','wowSwipeThreshold','wowMoveSize','wowJumpSize','wowSteerRun','wowPrecision','wowHorizontalAssist','wowInteract','wowInteractBinding','wowLayoutPreset','autoRunButton','positions','controlScales','wowHoldEnabled','wowHoldMs','wowHoldTravel','wowMouseSlop']){
      if(source[k]!==undefined)result[k]=JSON.parse(JSON.stringify(source[k]));
    }
    return result;
  }
  function loadProfile(p){let next=p==='wowretail'?retailDefaults():profileDefaults(p);try{const data=JSON.parse(localStorage.getItem(profileStore(p))||'null');if(data&&typeof data==='object')next={...next,...data};else if(p!=='wow'){for(const k of ['axisMode','isolateSticks'])next[k]=initialWoW[k];}}catch(_){}for(const k of ['wowWheelEnabled','wowChatBindingReady','wowChatNativeAuto','cpTiltRange','cpTiltDead','cpTiltInvert'])delete next[k];if(!next.positions||typeof next.positions!=='object'||Array.isArray(next.positions))next.positions={};if(!['snapshot','fresh','live'].includes(next.axisMode))next.axisMode='snapshot';if(!['screen','swipe','joystick','native'].includes(next.cameraMode))next.cameraMode='screen';next.swipeGain=Math.max(.4,Math.min(4,Number(next.swipeGain)||2.2));next.sensitivity=next.swipeGain;if((p==='cyberpunk'||p==='cyberdrive')&&!next.cpTwoThumb120){if(Number(next.cpThreshold)===5)next.cpThreshold=3;if(Number(next.cpStop)===30)next.cpStop=45;if(Number(next.cpAimScale)===.48)next.cpAimScale=.70;next.cpTwoThumb120=true;}for(const k of ['cpSafeFire','cpFireHold','cpRecommendedBackup'])delete next[k];
    // Migrate only previous tuning defaults; retain custom layouts and non-default settings.
    if((p==='cyberpunk'||p==='cyberdrive')&&!next.cpPrecision135){
      if(Number(next.cpStop)===45)next.cpStop=30;
      if(p==='cyberpunk'){if(Number(next.cpAimScale)===.70)next.cpAimScale=.45;if(Number(next.cpDoubleTap)===260)next.cpDoubleTap=320;}
      if(p==='cyberdrive'){if(Number(next.cpSteerTravel)===.65)next.cpSteerTravel=1.30;if(Number(next.cpSteering)===1.65)next.cpSteering=2.15;}
      next.cpPrecision135=true;
    }
    if(!next.cpLayout145&&(p==='cyberpunk'||p==='cyberdrive')){
      if(p==='cyberdrive'){
        // Explicitly customized placements stay put; old defaults move lower.
        for(const [id,x] of [['cd_gas',94],['cd_brake',81]]){
          const pos=next.positions[id];
          if(Array.isArray(pos)&&pos[0]===x&&pos[1]===78)delete next.positions[id];
        }
      }else{
        for(const id of ['cp_sprint','cp_crouch']){
          const pos=next.positions[id];
          if(Array.isArray(pos)&&Number(pos[0])<50)delete next.positions[id];
        }
      }
      next.cpLayout145=true;
    }
    if(!next.cpLayout146&&(p==='cyberpunk'||p==='cyberdrive')){
      if(p==='cyberpunk'){
        for(const id of ['cp_sprint','cp_crouch']){
          const pos=next.positions[id];
          if(Array.isArray(pos)&&(Number(pos[0])<55||Number(pos[1])<77))delete next.positions[id];
        }
        const call=next.positions.cp_right;
        if(Array.isArray(call)&&call[0]===23&&call[1]===19)delete next.positions.cp_right;
      }else{
        const camera=next.positions.cd_camera;
        if(Array.isArray(camera)&&camera[0]===69&&camera[1]===23)delete next.positions.cd_camera;
      }
      next.cpLayout146=true;
    }
    if(p==='cyberdrive'){
      // Only migrate the exact old Balanced tuple. Precision, Quick and custom controls stay tuned.
      if(!next.cpDrive143){
        if(Number(next.cpSteerTravel)===1.05&&Number(next.cpSteering)===1.85&&Number(next.cpSteerDead)===.035&&Number(next.cpSteerComp)===0&&next.cpSteerAdaptive){
          Object.assign(next,{cpSteerTravel:1.25,cpSteering:2.10,cpSteerDead:.020});
        }
        next.cpDrive143=true;
      }
      if(!next.cpDrive146){
        if(Number(next.cpSteerTravel)===1.25&&Number(next.cpSteering)===2.10&&Number(next.cpSteerDead)===.020&&Number(next.cpSteerComp)===0&&next.cpSteerAdaptive)next.cpSteerTravel=1.50;
        next.cpDrive146=true;
      }
      next.moveOrigin='floating';
      if(!next.cpDrive140){
        if(Number(next.cpSteerTravel)===1.30&&Number(next.cpSteering)===2.15){next.cpSteerTravel=1.60;next.cpSteering=2.40;}
        next.cpDrive140=true;
      }
    }
    if(p==='cyberpunk'){next.cameraMode='screen';next.cpStrict=true;next.cpAimToggle=next.cpAimToggle!==false;next.isolateSticks=true;next.moveOrigin='floating';next.leftHanded=false;if(!next.cpGestures123){delete next.positions.cp_fire;next.positions.cp_scan=[82,12];next.cpGestures123=true;}}
    if(studioPositions[p]&&!next.cpStudio148){
      // Update only the listed controls. Their new anchors are also the layout-reset defaults.
      for(const id of Object.keys(studioPositions[p]))delete next.positions[id];
      if(p==='cyberdrive'){const savedSize=Number(next.size);if(!Number.isFinite(next.cpSteerReferenceSize)&&Number.isFinite(savedSize))next.cpSteerReferenceSize=Math.max(.65,Math.min(1.4,savedSize));Object.assign(next,studioDrivingSizing);}
      next.cpStudio148=true;
    }
    if(p==='cyberdrive'&&!next.cpGameTune153)applyGameSteering(next);
    if(p==='cyberdrive'&&!next.cpRefine156){Object.assign(next,{cpPedalCurve:1.45,cpBrakeCurve:.8,cpBrakeTravel:.75,cpBrakeDead:.04,cpWheelOpacity:.35,cpRefine156:true});}if(p==='cyberdrive')delete next.positions.cd_direction;
    if(p==='cyberdrive'){if(!next.cpLarge154){next.cpDriveStickSize=Math.max(2,Number(next.cpDriveStickSize)||0);next.cpWheelVisualScale=1;next.cpCombinedHeight=Math.max(1,Number(next.cpCombinedHeight)||0);next.cpLarge154=true;}for(const k of ['cpCombinedPedal','cpAnalogPedals','cpDrivePedalSize'])delete next[k];}
    delete next.autoResume;delete next.keepScreenAwake;sanitizePositions(next);if(p==='cyberdrive'&&!Number.isFinite(next.cpSteerReferenceSize))next.cpSteerReferenceSize=next.size;return isWowProfile(p)?upgradeWoW(next):removeZones(next);}
  try{localStorage.setItem(key,JSON.stringify(initialWoW));}catch(_){}
  if(profile!=='wow')settings=loadProfile(profile);
  const save = () => {try { localStorage.setItem(profileStore(profile), JSON.stringify(settings));localStorage.setItem(profileKey,profile); } catch (_) {}};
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
  let cpAimLatched=false;
  function setCpAim(on){cpAimLatched=!!on;btn(6,on?1:0);const e=nodes.get('cp_aim');if(e){e.classList.toggle('held',on);e.setAttribute('aria-pressed',String(on));}}
  function clearCpAim(){if(cpAimLatched)setCpAim(false);}
  // Cyberpunk dialogue is a digital D-pad action, not a movement axis.
  let dialoguePulse=null,dialogueTimer=null;
  function clearDialoguePulse(){clearTimeout(dialogueTimer);dialogueTimer=null;const i=dialoguePulse;dialoguePulse=null;if(i!==null&&!nodes.get(i===12?'mn_up':'mn_down')?.dataset.hold)btn(i,0);}
  function pulseDialogue(i){clearDialoguePulse();if(buttons[i].pressed)return;dialoguePulse=i;btn(i,1);dialogueTimer=setTimeout(clearDialoguePulse,90);}
  let cpTapTimer=null,cpTapCandidate=null,cpFireAt=0,cpScanLatched=false,cpGestureFire=false;
  function setCpScan(on){cpScanLatched=!!on;btn(4,on?1:0);const e=nodes.get('cp_scan');if(e){e.classList.toggle('held',on);e.setAttribute('aria-pressed',String(on));}}
  function clearCpScan(){if(cpScanLatched)setCpScan(false);}
  function clearCpTap(){clearTimeout(cpTapTimer);cpTapTimer=null;cpTapCandidate=null;cpGestureFire=false;if(profile==='cyberpunk'){if(!nodes.get('cp_fire')?.dataset.hold)btn(7,0);root?.classList.remove('cp-firing');}}
  function beginCpFire(){clearCpTap();cpFireAt=performance.now();cpGestureFire=true;btn(7,1);root?.classList.add('cp-firing');}
  function releaseCpFire(normal){clearTimeout(cpTapTimer);cpTapTimer=null;if(!normal){clearCpTap();return;}const remain=Math.max(0,110-(performance.now()-cpFireAt));if(remain>0)cpTapTimer=setTimeout(clearCpTap,remain);else clearCpTap();}
  let stopThumb=()=>{},closeUtilities=()=>{},syncUtilities=()=>{};
  function reset(reason='manual'){stopThumb();closeUtilities();for(const up of [...keyOwners.values()])up(); for(const id of latchedModifiers.keys())unlatchModifier(id);for(const timer of pendingChordReleases)clearTimeout(timer);pendingChordReleases.clear();for(const i of pendingDigitalReleases.keys())cancelDigitalRelease(i);wowHoldBridge.cancel();clearWowGuard(); clearCpTap(); clearDialoguePulse(); clearCpAim(); clearCpScan();  clearTimeout(sprintTimer);sprintTimer=null;clearScreenGesture(); stopAuto(); for(const release of active.values()) release(); active.clear(); modifierOwners.clear();  axes.fill(0); for(let i=0;i<17;i++)btn(i,0); change(); }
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
  // Standard Gamepad mapping: A/B/X/Y=0–3, LB/RB=4–5, LT/RT=6–7, View/Menu=8–9, LS/RS=10–11, D-pad=12–15.
  const spec=(p,id,code,label,x,y,w=43,icon=id,extra=false)=>[p+'_'+id,code,label,x,y,w,icon,extra];
  const sf=(...a)=>spec('sf',...a), wt=(...a)=>spec('wt',...a), st=(...a)=>spec('st',...a);
  const starfield=[...common,sf('fire',7,'Fire / RT',92,71,54,'fire'),sf('aim',6,'Aim / LT',9,42,49,'aim'),sf('jump',3,'Jump / Y',83,89,44,'jump'),sf('reload',2,'Reload / X',80,70,43,'reset'),sf('activate',0,'Activate / A',92,89,44,'hand'),sf('sneak',1,'Sneak / B',22,81,39,'crouch'),sf('sprint',10,'Sprint / LS',21,57,39,'run'),sf('grenade',5,'Grenade / RB',92,43,40,'grenade'),sf('scanner',4,'Scanner / LB',9,24,38,'scan'),sf('melee',11,'Melee / RS',80,42,39,'sword'),sf('menu',9,'Data menu / Menu',58,12,35,'menu'),sf('view',8,'View / POV',42,12,35,'eye'),...[[12,'up',42,40],[13,'down',42,72],[14,'left',35,56],[15,'right',49,56]].map(([i,k,x,y])=>sf(k,i,'D-pad '+k,x,y,37,k,true))];
  // Witcher: two-thumb combat, all core actions visible, context remains game-controlled.
  const witcher=[['move','stick','Movement',12,79,100],['look','stick','Camera',61,50,88],
    wt('fast',2,'Fast attack / X',90,66,50,'sword'),wt('strong',3,'Strong attack / Y',77,66,43,'heavy'),
    wt('dodge',1,'Dodge / Jump / B',77,89,46,'dodge'),wt('interact',0,'Interact / Sprint / A',90,89,48,'hand'),
    wt('block',6,'Block / Senses / LT',8,42,49,'shield'),wt('quick',4,'Quick access / LB',8,16,40,'grid'),
    wt('sign',7,'Cast sign / RT',21,49,46,'magic'),wt('item',5,'Quick item / RB',90,42,40,'potion'),
    wt('horse',10,'Call horse (press twice) / LS',34,49,38,'horse'),wt('lock',11,'Lock target / Change objective / RS',26,72,38,'aim'),
    wt('view',8,'View / pause',49,11,34,'pause'),wt('menu',9,'Game menu / Menu',64,11,34,'menu'),
    ...[[12,'up','Consumable 1',22,17],[13,'down','Consumable 2',34,17],[14,'left','Steel sword',22,32],[15,'right','Silver sword',34,32]].map(([i,k,l,x,y])=>wt(k,i,l,x,y,34,k))];
  const standard=[...common,st('a',0,'A',92,89,44,'A'),st('b',1,'B',83,89,44,'B'),st('x',2,'X',80,70,43,'X'),st('y',3,'Y',92,71,54,'Y'),st('lb',4,'LB',9,24,38,'LB'),st('rb',5,'RB',80,42,39,'RB'),st('lt',6,'LT',9,42,49,'LT'),st('rt',7,'RT',92,43,45,'RT'),st('ls',10,'LS',21,57,39,'LS'),st('rs',11,'RS',22,81,39,'RS'),st('menu',9,'Menu',58,12,35,'menu'),st('view',8,'View',42,12,35,'eye'),...[[12,'up',42,40],[13,'down',42,72],[14,'left',35,56],[15,'right',49,56]].map(([i,k,x,y])=>st(k,i,'D-pad '+k,x,y,37,k,true))];
  const cp=(...a)=>spec('cp',...a), cd=(...a)=>spec('cd',...a);
  // Cyberpunk Alternative scheme. Context-sensitive actions remain game-controlled.
  const cyberpunk=studioConfig('cyberpunk',[...common,cp('aim',6,'Aim / block / LT',68,62,49,'aim'),cp('jump',0,'Jump / A',92,84,44,'jump'),cp('use',2,'Interact / reload / X',92,58,44,'hand'),cp('dash',1,'Dodge / dash / B',82,84,44,'dodge'),cp('crouch',11,'Crouch / RS',72,90,39,'crouch'),cp('sprint',10,'Sprint / LS',62,90,34,'run'),cp('scan',4,'Hacking / scanner toggle / LB',82,12,44,'scan'),cp('gadget',5,'Combat gadget / RB',92,32,44,'grenade',true),cp('weapon',3,'Weapon / quick access / Y',82,32,41,'sword'),cp('heal',12,'Use item / D-pad up',23,35,42,'heal',true),cp('menu',9,'Pause / Menu',70,13,36,'pause'),cp('view',8,'Game menu / View',30,13,36,'menu'),...[[13,'down','Dialogue down / phone (hold)',42,72],[14,'left','D-pad left / radio',35,56],[15,'right','Call vehicle / garage (hold)',19,19]].map(([i,k,l,x,y])=>cp(k,i,l,x,y,37,k,true))]);
  const cyberdrive=studioConfig('cyberdrive',[...common,cd('combined','combined','Gas / brake / reverse slider',78,86,72,'pedal'),cd('handbrake',0,'Handbrake / A',94,49,44,'stop'),cd('exit',1,'Exit vehicle (hold) / B',82,49,42,'exit'),cd('horn',2,'Horn / reload / X',94,23,40,'horn'),cd('weapon',3,'Weapon / Y',82,23,40,'sword',true),cd('scan',4,'Scanner / aim in vehicle combat / LB',8,35,44,'scan',true),cd('radio',5,'Radio / fire in vehicle combat / RB',23,35,40,'radio'),cd('resetcam',10,'Reset camera / LS',23,56,39,'reset',true),cd('reversecam',11,'Reverse camera / RS',23,84,39,'eye',true),cd('view',8,'Game menu / View',30,13,36,'menu'),cd('menu',9,'Pause / Menu',70,13,36,'pause'),cd('camera',15,'Switch camera / D-pad right',65,30,40,'camera'),...[[12,'up',42,40],[13,'down',42,72],[14,'left',35,56]].map(([i,k,x,y])=>cd(k,i,'D-pad '+k,x,y,37,k,true))]);
  const wowretail=wow.map(row=>[...row]);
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
  function enableWarrior(target){
    if(target.ctBar)return;
        target.ctBackup=JSON.parse(JSON.stringify({positions:target.positions,controlScales:target.controlScales,leftHanded:!!target.leftHanded,wowInteract:!!target.wowInteract,autoRunButton:!!target.autoRunButton,foreverUndo:target.foreverUndo}));
        target.ctBar=true;target.ctCols=2;target.leftHanded=false;target.wowInteract=true;target.autoRunButton=true;
        for(const [id,pos] of Object.entries({move:[11,78],jump:[94,77],interact:[94,59],autorun:[22,74],ctesc:[5,40]})){
          target.positions[id]=pos;target.controlScales[id]=id==='move'?1.1:1;
        }
  }
  const warriorPreset = null; // CLOUD_TOUCH_WARRIOR
  function applyWarrior(target,preset){
    if(!preset||!Number.isSafeInteger(preset.revision)||preset.revision<=(target.ctRevision||0))return false;
    if(preset.native===true){
      enableWarrior(target);target.ctRevision=preset.revision;target.ctNative=true;target.wowHoldEnabled=true;target.autoRunButton=true;
      return true;
    }
    if(![0,2,3,4,6].includes(preset.cols)||!Array.isArray(preset.hidden)||preset.hidden.some(i=>!Number.isInteger(i)||i<0||i>=12)||new Set(preset.hidden).size>=12)return false;
    enableWarrior(target);target.ctNative=false;target.ctRevision=preset.revision;target.ctCols=preset.cols;
    target.ctHidden=Object.fromEntries(preset.hidden.map(i=>[i,true]));if(!Array.isArray(target.ctOrder))target.ctOrder=[];
    reflowSkills(target);
    return true;
  }
  function createActionEditor(onUpdate){
    const host=make('details','ct-edit');host.append(make('summary','','Warrior action bars & Esc'));
    const hint=make('div','hint','Test your keys before hiding the WoW bars.');
    const button=action('Enable',()=>{
      reset('action-bar');
      if(settings.ctBar){
        const backup=settings.ctBackup;
        if(backup){for(const k of ['positions','controlScales','leftHanded','wowInteract','autoRunButton','foreverUndo']){if(backup[k]==null)delete settings[k];else settings[k]=backup[k];}}
        delete settings.ctBackup;settings.ctBar=false;settings.ctNative=false;
      }else{
        enableWarrior(settings);
      }
      refresh();
    });
    const refresh=()=>{save();config=activeConfig();layout();render();onUpdate();};
    const more=make('details'),fields=make('div'),list=make('div','ct-list');
    more.append(make('summary','','Layout, input & opacity'));
    let editing=false,index=0;
    const instruction=make('div','hint'),selected=make('strong');
    const toggleEdit=action('Edit keys & order',()=>{editing=!editing;render();});
    const showAll=action('Show all',()=>{settings.ctHidden={};align();});
    const quick=make('div','line');quick.append(toggleEdit,showAll);
    function picker(name,items,changed,parent=more){
      const line=make('label','',name),select=make('select');
      for(const [key,txt] of items){const o=make('option','',txt);o.value=String(key);select.append(o);}
      select.addEventListener('change',()=>changed(select.value));line.append(select);parent.append(line);return select;
    }
    host.append(button,quick,instruction,list,fields,more,hint);fields.append(selected);
    const nativeBar=action('Use EUI spells',()=>{
      reset('action-bar');enableWarrior(settings);settings.ctNative=!settings.ctNative;
      editing=false;refresh();
    });
    host.insertBefore(nativeBar,quick);
    const mode=picker('Input',[['key','Keyboard · test first'],['pad','Controller']],v=>{settings.ctPad=v==='pad';refresh();});
    const grid=picker('Arrangement',[[2,'Compact · all active'],[0,'Circular'],[4,'4 columns'],[3,'3 columns'],[6,'6 columns']],v=>{settings.ctCols=Number(v);align();});
    const size=picker('Size',[[.8,'Small'],[1,'Standard'],[1.2,'Large']],v=>{settings.ctSize=Number(v);align();});
    const opacityLine=make('label'),opacityTitle=make('span'),opacity=make('input');
    opacity.type='range';opacity.min='20';opacity.max='100';opacity.step='1';
    opacityLine.append(opacityTitle,opacity);more.append(opacityLine);
    function paintOpacity(){
      const value=wowNum('ctOpacity',72,20,100);
      opacity.value=String(value);opacityTitle.textContent='Icon opacity · '+value+'%';
      for(const el of [hud,host])el.style.setProperty('--spell-alpha',String(value/100));
    }
    opacity.addEventListener('input',()=>{settings.ctOpacity=Number(opacity.value);paintOpacity();});
    opacity.addEventListener('change',()=>save());
    function align(){reflowSkills(settings);refresh();}
    more.append(action('Reset ability positions',align),make('div','hint','Changing size or columns resets individual slot positions. Move controls: drag to move or tap a spell to deactivate. Restore it here. Visibility changes repack the skills.'));
    const key=picker('Keyboard key',Array.from(keysAllowed,k=>[k,k]),v=>{settings.ctKeys={...settings.ctKeys,[index]:v};refresh();},fields);
    const line=make('label','','Custom name'),name=make('input');name.type='text';name.maxLength=16;name.placeholder='Ability name';name.autocomplete='off';
    for(const ev of ['keydown','keyup','keypress','beforeinput','paste'])name.addEventListener(ev,e=>e.stopPropagation());
    name.addEventListener('input',()=>{settings.ctNames={...settings.ctNames,[index]:name.value};save();layout();summary();});
    line.append(name);fields.append(line);
    const art=picker('Warrior icon',warrior.map(([title],i)=>[i,title]),v=>{settings.ctArt={...settings.ctArt,[index]:Number(v)};refresh();},fields);
    const earlier=action('Move earlier',()=>shift(-1)),later=action('Move later',()=>shift(1));
    function shift(by){
      const ids=activeSlots(),at=ids.indexOf(index),to=at+by;
      if(at<0||to<0||to>=ids.length)return;
      [ids[at],ids[to]]=[ids[to],ids[at]];settings.ctOrder=ids;align();
    }
    const tiles=warrior.map((_,i)=>{
      const t=action('',()=>{if(editing){index=i;render();return;}settings.ctHidden={...settings.ctHidden,[i]:!settings.ctHidden?.[i]};align();});
      t.classList.add('ct-tile');list.append(t);return t;
    });
    const toolbar=make('div','line');toolbar.append(earlier,later);
    fields.append(toolbar);
    const table=make('div','hint');table.style.whiteSpace='pre-line';more.append(table);
    function summary(){
      const ids=activeSlots();
      table.textContent=ids.map(i=>(i+1)+' · '+slotLabel(i)+'   '+slotName(i)).join('\n')||'All abilities hidden. Tap an icon to restore it.';
      if(!settings.ctPad&&new Set(ids.map(i=>slotKey(i))).size<ids.length)table.textContent+='\nDuplicate keys share the same WoW binding.';
      instruction.textContent=editing?'Select an icon, then edit below.':ids.length+' of 12 · Tap to hide or restore.';
      selected.textContent=slotName(index)+' · '+slotLabel(index);
      tiles.forEach((t,i)=>{t.classList.toggle('is-selected',editing&&index===i);drawAbility(t,i);t.title=slotName(i);t.setAttribute('aria-pressed',String(ids.includes(i)));});
    }
    function render(){
      host.hidden=profile!=='wow';if(host.hidden)return;
      paintOpacity();
      const native=settings.ctBar&&settings.ctNative===true;
      nativeBar.textContent=native?'Use Cloud Touch spells':'Use EUI spells';
      for(const el of [quick,instruction,list,more])el.hidden=native;
      hint.textContent=native?'Tap the WoW action bar directly. Your Cloud Touch spell layout is saved.':'Test your keys before hiding the WoW bars.';
      button.textContent=native?'Disable Warrior controls & Esc':settings.ctBar?'Disable Warrior bar':'Enable Warrior bar & Esc';
      mode.value=settings.ctPad?'pad':'key';grid.value=String(settings.ctCols||0);size.value=String(settings.ctSize||1);
      key.disabled=!!settings.ctPad;fields.hidden=native||!editing;toggleEdit.textContent=editing?'Done editing':'Edit keys & order';showAll.disabled=activeSlots().length===12;key.value=slotKey(index);name.value=settings.ctNames?.[index]||'';name.placeholder=warrior[artIndex(index)][0];
      art.value=String(artIndex(index));
      const ids=activeSlots(),at=ids.indexOf(index);
      earlier.disabled=at<=0;later.disabled=at<0||at===ids.length-1;
      summary();
    }
    return {host,render};
  }
  wow.push(['ctesc','act','Escape',5,40,42,'grid'],...slotIDs.map((id,i)=>[id,'act','Action '+(i+1),75,75,42,'grid']));
  const configs={wow,cyberpunk,cyberdrive,wowretail};let config=configs[profile];
  const companionLayout = null; // CLOUD_TOUCH_LAYOUT_PAYLOAD
  function applyCompanionLayout(target,p,preset){
    if(p==='wow'&&target.ctBar)return false;
    if(!preset||typeof preset.revision!=='string'||!/^\d{1,16}$/.test(preset.revision)||(/^\d{1,16}$/.test(target.companionLayoutRevision||'')&&BigInt(target.companionLayoutRevision)>=BigInt(preset.revision))||!preset.controls||typeof preset.controls!=='object')return false;
    let changed=false;
    for(const [id] of configs[p]||[]){if(!Object.prototype.hasOwnProperty.call(preset.controls,id))continue;const entry=preset.controls[id];if(!entry||typeof entry!=='object')continue;
      if(Array.isArray(entry.position)&&entry.position.length===2&&entry.position.every(Number.isFinite)&&entry.position[0]>=3&&entry.position[0]<=97&&entry.position[1]>=6&&entry.position[1]<=94){target.positions={...target.positions,[id]:entry.position.slice()};changed=true;}
      if(typeof entry.scale==='number'&&Number.isFinite(entry.scale)&&entry.scale>=.6&&entry.scale<=1.6){target.controlScales={...target.controlScales,[id]:entry.scale};changed=true;}
    }
    if(changed)target.companionLayoutRevision=preset.revision;return changed;
  }
  if(companionLayout)for(const p of profiles){const preset=companionLayout[p];if(!preset)continue;const target=p===profile?settings:loadProfile(p);if(applyCompanionLayout(target,p,preset)){try{localStorage.setItem(profileStore(p),JSON.stringify(target));}catch(_){}}}
  if(warriorPreset){
    const target=profile==='wow'?settings:loadProfile('wow');
    if(applyWarrior(target,warriorPreset))try{localStorage.setItem(profileStore('wow'),JSON.stringify(target));}catch(_){}
  }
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
  const mn=(...a)=>spec('mn',...a);
  const menuConfig=[['menu_move','stick','Menu navigation left stick',14,73,90],['menu_scroll','stick','Scroll / right stick',86,73,90],mn('up',12,'D-pad up',33,34,44,'up'),mn('down',13,'D-pad down',33,72,44,'down'),mn('left',14,'D-pad left',26,53,44,'left'),mn('right',15,'D-pad right',40,53,44,'right'),mn('a',0,'Confirm / A',70,73,52,'A'),mn('b',1,'Back / B',70,48,48,'B'),mn('x',2,'X',58,73,40,'X'),mn('y',3,'Y',58,48,40,'Y'),mn('lb',4,'Previous tab / LB',25,16,40,'LB'),mn('rb',5,'Next tab / RB',75,16,40,'RB'),mn('view',8,'View',43,17,34,'eye'),mn('menu',9,'Menu',57,17,34,'pause'),mn('lt',6,'LT',13,33,44,'LT'),mn('rt',7,'RT',87,33,44,'RT'),mn('ls',10,'Left stick click / LS',13,49,36,'LS'),mn('rs',11,'Right stick click / RS',87,49,36,'RS')];
  const cpFireControl=cp('fire',7,'Fire / RT (hold and drag)',58,63,44,'fire',true);
  const wowTargets=[spec('wow','friend',4,'Target friendly / LB',10,30,44,'LB'),spec('wow','enemy',5,'Target hostile / RB',90,30,44,'RB')];
  const wowAbilityControls=[spec('wow','modlt',6,'Ability bar LT',30,25,40,'LT'),spec('wow','modrt',7,'Ability bar RT',70,25,40,'RT'),spec('wow','modboth','triggers','Ability bar LT+RT',50,25,48,'RT')];
  const wowMenuChords=[mn('shoulders','shoulders','Hold LB + RB',39,91,44,'LB'),mn('triggers','triggers','Hold LT + RT',58,91,44,'RT')];
  const wowShortcuts=[mn('bag','shortcut:1','Backpack',20,32,54,'grid'),mn('quest','shortcut:12','Quest tracker',50,32,54,'flag'),mn('chat','shortcut:13','Chat',80,32,54,'menu'),mn('buffs','shortcut:3','Buffs',20,70,54,'heal'),mn('prevset','shortcut:14','Previous ability set',50,70,54,'left'),mn('nextset','shortcut:15','Next ability set',80,70,54,'right')];
  const essentialIds={wow:['move','look','jump','interact','ctesc',...slotIDs],wowretail:['move','look','jump','interact','autorun'],cyberpunk:['move','look','cp_aim','cp_jump','cp_use','cp_dash','cp_crouch','cp_sprint','cp_scan','cp_gadget','cp_weapon','cp_heal','cp_menu','cp_view'],cyberdrive:['move','look','cd_combined','cd_handbrake','cd_exit','cd_camera','cd_menu','cd_view']};
  function activeConfig(){if(menuMode)return [];if(profile==='cyberpunk'&&contextMode==='loot')return [];if(profile==='cyberpunk'&&contextMode==='radial')return cyberpunk.filter(c=>c[0]==='cp_weapon');const rows=(configs[profile]||[]).filter(c=>essentialIds[profile]?.includes(c[0])&&(c[1]!=='act'||settings.ctBar)&&(!slotIDs.includes(c[0])||(!settings.ctNative&&activeSlots().includes(slotIDs.indexOf(c[0]))))).map(c=>c[7]?c.map((v,i)=>i===7?false:v):c);if(profile==='cyberpunk'&&(settings.cpFireAlways||settings.cpDoubleTapFire===false))rows.push(cpFireControl.map((v,i)=>i===7?false:v));return rows;}
  function nativeSurfaceMode(){return !visible||menuMode||contextMode==='loot'||wowNativeUi();}
  const allConfig=[...new Map([...Object.entries(configs).flatMap(([p,rows])=>rows.filter(c=>essentialIds[p].includes(c[0]))),cpFireControl].map(a=>[a[0],a])).values()];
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
    exit:'<path d="M11 3H4v18h7m-1-9h11m-4-4 4 4-4 4"/>',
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
  function layout(){syncUtilities();hud.style.setProperty('--spell-alpha',String(wowNum('ctOpacity',72,20,100)/100));const r=hud.getBoundingClientRect();const geometry=[];const ids=new Set(config.map(a=>a[0]));for(const [id,e] of nodes)e.hidden=!ids.has(id);for(const [id,,,x,y,w,,extra] of config){const e=nodes.get(id);if(!e)continue;const idx=slotIDs.indexOf(id),cell=idx>=0&&r.width&&r.height?actionBox(idx,r.width,r.height):null;const pos=cell?displayPosition(id,cell.x,cell.y):displayPosition(id,x,y);paintAction(e,id);const themed=profile==='wow'&&settings.ctNative&&settings.ctBar&&!menuMode;e.classList.toggle('ct-quiet',!!themed&&['move','jump','interact','ctesc'].includes(id));if(id==='interact'||id==='jump')setIcon(e,themed?(id==='jump'?'ctWing':'ctSpark'):id,id==='jump'?'Jump':'Interact');const isStick=nodes.get(id).classList.contains('stick');if(id==='move'){const wheel=profile==='cyberdrive'&&!menuMode;e.classList.toggle('drive-wheel',wheel);const knob=e.querySelector('.knob');if(knob)setIcon(knob,wheel?'steeringwheel':'compass',wheel?'Steering wheel':'Movement');e.setAttribute('aria-label',wheel?'Steering wheel':'Movement');}const individual=isWoW()&&!menuMode?(id==='move'?wowNum('wowMoveSize',1,.65,1.5):id==='jump'?wowNum('wowJumpSize',1,.65,1.5):1):1;const driveSize=profile==='cyberdrive'&&!menuMode?driveControlSize(id,w*settings.size,r.width,r.height):null;const nominal=cell?.size??driveSize??Math.min(w*settings.size*individual,r.height*(menuMode?(isStick?.27:.16):(id==='move'||id==='look'?(profile==='witcher'&&id==='move'?.29:.25):.145)));const sz=fitCyberPair(id,Math.min(r.width||Infinity,r.height||Infinity,nominal*controlScale(id)),pos,r);const combined=id==='cd_combined',box=combined?combinedPedalBox(pos,r):null;const cw=box?.width??sz,ch=box?.height??sz;e.hidden=!!extra&&!extras&&!edit;const xp=box?box.x:r.width?hudCenter(r.width,pos[0],cw):0;const yp=box?box.y:r.height?hudCenter(r.height,pos[1],ch):0;e.style.left=r.width?xp+'px':pos[0]+'%';e.style.top=r.height?yp+'px':pos[1]+'%';e.style.width=cw+'px';e.style.height=ch+'px';const wheel=id==='move'&&profile==='cyberdrive'&&!menuMode;const quiet=isCyber()&&!menuMode&&(!!extra||['cd_horn','cd_radio','cd_camera','cd_view','cd_menu','cp_view','cp_menu'].includes(id));e.classList.toggle('secondary',quiet);e.style.opacity=wheel&&settings.cpWheelOpacity>0?wowNum('cpWheelOpacity',.4,.15,1):quiet&&settings.cpHudQuiet?Math.min(settings.opacity,.22):settings.opacity;e.style.setProperty('--normal-opacity',e.style.opacity);if(wheel)e.style.setProperty('--wheel-visual',wowNum('cpWheelVisualScale',1,.65,1));if(id==='look'){e.hidden=!['swipe','joystick'].includes(settings.cameraMode);e.classList.toggle('swipe',settings.cameraMode==='swipe');}if(id==='autorun')e.hidden=!settings.autoRunButton;if(id==='interact')e.hidden=!settings.wowInteract&&!edit;if(isWoW()&&!menuMode)e.classList.toggle('round-wow',settings.wowLayoutPreset!=='original'&&['jump','interact','autorun'].includes(id));else e.classList.remove('round-wow');geometry.push({id,x:xp,y:yp,w:cw,h:ch,hidden:e.hidden});}if(layoutWarning){const pairs=controlOverlaps(geometry);layoutWarning.textContent=pairs.length?'Possible control overlap: '+pairs.slice(0,4).map(p=>p.join(' / ')).join(', '):'No bounding-box overlaps in this layout.';}}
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
  function buttonRoute(ev){for(const el of ev.composedPath())if(buttonRoutes.has(el))return buttonRoutes.get(el);return null;}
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
  function clearScreenGesture(){cpFloatingId=null;if(screenGesture||buttonLook)stopScreen('reset');buttonLook=null;clearTimeout(screenTimer);screenTimer=null;screenTouches.clear();screenPointers.clear();screenGesture=null; suppressClick=null;axes[2]=axes[3]=0;change();}
  function screenActive(){return !nativeSurfaceMode()&&contextMode!=='radial'&&enabled&&visible&&!edit&&!menuMode&&settings.cameraMode==='screen'&&panel&&panel.hidden&&!document.hidden;}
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
  function precisionVector(dx,dy,dt){const mag=Math.hypot(dx,dy);if(!mag)return [0,0];const speed=mag/Math.max(8,Math.min(80,dt));const gain=wowNum('swipeGain',3.5,.4,4);const input=speed*gain*(settings.adaptiveCamera?(.75+.65*Math.min(1,speed/1.2)):1);const strength=Math.min(1,Math.tanh(input*1.15));let x=dx/mag*strength,y=dy/mag*strength;if(settings.wowHorizontalAssist&&Math.abs(dx)>2.5*Math.abs(dy))y*=.45+.55*Math.min(1,Math.abs(dy/dx)*2.5);return [x*(settings.invertX?-1:1),y*(settings.invertY?-1:1)];}
  function wowCamera(x,y){return isWoW()&&!menuMode?[clamp(x,-1,1),clamp(y*wowNum('verticalRatio',.8,.25,1.5),-1,1)]:[x,y];}
  let hitBounds=null,hitAt=-Infinity;function hitStream(){const now=performance.now();if(now-hitAt>80){hitBounds=streamBounds();hitAt=now;}return hitBounds;}
  window.addEventListener('resize',()=>{hitAt=-Infinity;});window.visualViewport?.addEventListener('resize',()=>{hitAt=-Infinity;});
  function wowHoldEligible(){return settings.wowHoldEnabled!==false&&isWoW()&&enabled&&!edit&&!!panel?.hidden&&!document.hidden&&active.size===0&&latchedModifiers.size===0;}
  const wowHoldBridge=createWowHoldBridge(()=>performance.now(),wowHoldEligible,()=>{},setTimeout,clearTimeout,()=>settings.wowHoldMs,()=>settings.wowHoldTravel);
  rtcProbe.setMouseObserver(wowHoldBridge.observe);
  // Capture only a real, single-finger game-surface gesture. Native events are
  // never prevented here, and drag/multitouch/reset aborts the right-click.
  window.addEventListener('touchstart',ev=>{
    wowHoldBridge.cancel();
    if(!ev.isTrusted||!wowHoldEligible()||ev.touches.length!==1||ev.changedTouches.length!==1)return;
    const t=ev.changedTouches[0],path=ev.composedPath();
    if(path.includes(root)||path.some(el=>el instanceof Element&&el.matches('button,a,input,textarea,select,[contenteditable=true],[role=button],[role=dialog]')))return;
    const b=hitStream();
    if(b&&t.clientX>=b.left&&t.clientX<=b.right&&t.clientY>=b.top&&t.clientY<=b.bottom)wowHoldBridge.begin(t.identifier,t.clientX,t.clientY,b);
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
  function cameraAxis(x,y){x=Number.isFinite(x)?clamp(x,-1,1):0;y=Number.isFinite(y)?clamp(y,-1,1):0;[x,y]=wowCamera(x,y);if(axes[2]===x&&axes[3]===y)return;axes[2]=x;axes[3]=y;change();}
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
      cameraAxis(ax,ay);g.x=x;g.y=y;g.at=now;g.lastMotionAt=now;wake();armScreenStop(profile==='witcher'?wtStopDelay():isCyber()?cyberStopDelay():wowNum('swipeStop',35,25,100));return true;
    }
if(!g.claimed){if(Math.hypot(x-g.startX,y-g.startY)<swipeThreshold()||(isWoW()&&wowHoldBridge.protectCamera(x,y)))return false;g.claimed=true;g.x=x;g.y=y;g.at=now; // use initial direction, not a jump from the joystick center
      const d=Math.hypot(x-g.startX,y-g.startY);const v=Math.min(.85,d/24*settings.swipeGain);cameraAxis((x-g.startX)/d*v*(settings.invertX?-1:1),(y-g.startY)/d*v*(settings.invertY?-1:1));
    }else if(mag>=(isWoW()?Math.max(.7,Number(settings.swipeJitter)||.7):.7)){const dt=Math.max(8,Math.min(80,now-g.at)),speed=mag/dt;const strength=Math.min(1,speed*settings.swipeGain*(!isWoW()||settings.adaptiveCamera?(.75+.65*Math.min(1,speed/1.2)):1));cameraAxis(dx/mag*strength*(settings.invertX?-1:1),dy/mag*strength*(settings.invertY?-1:1));g.x=x;g.y=y;g.at=now;}else return true;
    wake();g.lastMotionAt=now;armScreenStop(isWoW()?wowNum('swipeStop',35,25,100):isCyber()?cyberStopDelay():50);return true;}
  // Strict isolation for Cyberpunk; WoW native secondary touches remain native until release.
  // Ownership survives reset until end/cancel, preventing an orphan native release.
  const ownedTouch=new Set(), ownedPointer=new Map();
  let cpFloatingId=null;
  const cpGameplay=()=>profile==='cyberpunk'&&!menuMode&&contextMode==='gameplay';
  // Recognize taps independently of the more sensitive camera motion threshold.
  // Bound both distance from touch-down and total travel so a swipe out and back cannot arm fire.
  function cpTapTravel(g,x,y){
    const dx=Math.hypot(x-(g.tapX??g.startX),y-(g.tapY??g.startY));
    g.tapPath=(g.tapPath||0)+dx;g.tapX=x;g.tapY=y;
    g.maxTravel=Math.max(g.maxTravel||0,Math.hypot(x-g.startX,y-g.startY));
  }
  function cpFirstTap(g,x,y,now){
    cpTapTravel(g,x,y);
    return now-g.startedAt<=200&&g.maxTravel<=6&&g.tapPath<=10;
  }
  function cpLeft(x){const r=hitStream();return r&&x<r.left+r.width*wowNum('cpMoveZone',.43,.30,.60);}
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
      if(isCyber()&&settings.moveOrigin==='floating'&&cpLeft(t.clientX)){
        const move=stickRoutes.get(nodes.get('move'));if(cpFloatingId===null&&move?.startFloating('touch:'+t.identifier,t.clientX,t.clientY))cpFloatingId=t.identifier;continue;
      }
      if(buttonLook||((cpGameplay()||profile==='witcher')&&screenGesture))continue;screenTouches.set(t.identifier,true);
      if(screenTouches.size===1&&!screenGesture){const now=performance.now();screenGesture={id:t.identifier,startX:t.clientX,startY:t.clientY,x:t.clientX,y:t.clientY,at:now,startedAt:now,distance:0,claimed:false};
        if(cpGameplay()){const first=cpTapCandidate;cpTapCandidate=null;const shoot=settings.cpDoubleTapFire!==false&&!nodes.get('cp_fire')?.dataset.hold&&first&&now-first.at<=wowNum('cpDoubleTap',320,180,400)&&Math.hypot(t.clientX-first.x,t.clientY-first.y)<=wowNum('cpTapDistance',100,40,120)&&!cpScanLatched&&!buttons[4].pressed;
          if(shoot){screenGesture.shoot=true;beginCpFire();}}
      }
      else{stopScreen('multitouch');screenGesture=null;}
    }
    if(owned){blockCameraTouch(ev,touchOwned(ev),ts);}else if(ts.length){compatGuard=null;suppressClick=null;}
  },{capture:true,passive:false});
  window.addEventListener('touchmove',ev=>{
    const owned=touchOwned(ev),ts=Array.from(ev.changedTouches||[]);
    if(nativeSurfaceMode()&&!owned.length)return;
    if(isWoW())for(const t of ts)if(nativeWowTouches.has(t.identifier))nativeWowTouches.set(t.identifier,{x:t.clientX,y:t.clientY});
    if(cpFloatingId!==null){const t=latestChangedTouch(ev,cpFloatingId);if(t)stickRoutes.get(nodes.get('move'))?.moveFloating(t.clientX,t.clientY,ev.timeStamp);}
    let claimed=false;
    if(screenActive()&&screenGesture&&screenTouches.size===1){const g=screenGesture,t=ts.find(t=>t.identifier===g.id);if(t){if(cpGameplay()&&!g.shoot)cpTapTravel(g,t.clientX,t.clientY);claimed=screenMove(g,t.clientX,t.clientY);}}
    if(isWoW()&&claimed&&screenGesture&&!screenGesture.routeClaimLogged){screenGesture.routeClaimLogged=true;wowHoldBridge.drag();}
    if(owned.length){blockCameraTouch(ev,owned,ts);}
    else if(claimed&&ts.length===1){if(ev.cancelable)ev.preventDefault();if(settings.isolateSticks)ev.stopImmediatePropagation();}
  },{capture:true,passive:false});
  for(const type of ['touchend','touchcancel'])window.addEventListener(type,ev=>{
    const ts=Array.from(ev.changedTouches||[]),owned=touchOwned(ev);if(nativeSurfaceMode()&&!owned.length){return;}
    for(const t of ts){if(t.identifier===cpFloatingId){cpFloatingId=null;stickRoutes.get(nodes.get('move'))?.endFloating(type==='touchend');}if(nativeWowTouches.delete(t.identifier)){noteNativeWow(t.clientX,t.clientY);}if(ownedTouch.delete(t.identifier))rememberEnd(t.clientX,t.clientY);screenTouches.delete(t.identifier);if(screenGesture?.id!==t.identifier)continue;
      const g=screenGesture;if(cpGameplay()){
        const normal=type==='touchend',now=performance.now();
        if(g.shoot)releaseCpFire(normal);
        else if(settings.cpDoubleTapFire!==false&&normal&&screenActive()&&!cpScanLatched&&!buttons[4].pressed&&cpFirstTap(g,t.clientX,t.clientY,now))cpTapCandidate={x:g.startX,y:g.startY,at:now};
        else cpTapCandidate=null;
      }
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
    let runTimer=null,runReady=false;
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
      if(dialogueStick()){
        const mag=Math.hypot(dx,dy);if(mag<=.24)dialogueArmed=true;
        if(dialogueArmed&&Math.abs(dy)>=.55&&Math.abs(dy)>Math.abs(dx)*1.15){dialogueArmed=false;pulseDialogue(dy<0?12:13);}
        setAxis(0,0);if(!settings.lightweight)knob.style.transform=`translate3d(0,${clamp(dy,-1,1)*visualRadius}px,0)`;return;
      }
      if(id==='move'&&profile==='cyberpunk'&&!menuMode&&contextMode==='gameplay'&&settings.cpSprintBoundary!==false){
        const distance=Math.hypot(x-originX,y-originY),forward=dy<0&&-dy>=Math.abs(dx)*.45;
        if(distance<sprintBoundary*.88){sprintOutside=false;e.classList?.remove('sprint-edge');}
        if(!sprintOutside&&distance>=sprintBoundary&&forward&&!sprintTimer){sprintOutside=true;e.classList?.add('sprint-edge');if(!nodes.get('cp_sprint')?.dataset.hold){btn(10,1);sprintTimer=setTimeout(()=>{sprintTimer=null;if(!nodes.get('cp_sprint')?.dataset.hold)btn(10,0);},150);}}
      }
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
      if(isWoW()&&id==='move'&&autoRunning&&settings.wowSteerRun){if(dy>.3){stopAuto();setAxis(ax,ay);}else{setAxis(ax,-Math.sqrt(Math.max(0,1-ax*ax)));}}else setAxis(ax,ay);
      const visual=Math.min(1,mag)*visualRadius;
      if(!settings.lightweight)knob.style.transform=`translate3d(${unitX*visual}px,${unitY*visual}px,0)`;
    }
    function start(k,x,y){
      if(current!==null||(!canControl()&&!edit))return false;wake();
      const r=e.getBoundingClientRect();if(!r.width||!r.height)return false;
      const floating=!menuStick&&!edit&&(camera?settings.cameraOrigin==='floating'||settings.cameraMode==='swipe':settings.moveOrigin==='floating');
      if(!camera&&!edit&&!(profile==='wowretail'&&id==='move'&&settings.wowSteerRun&&autoRunning))stopAuto();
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
      current=k;active.set(k,end);lastX=x;lastY=y;lastAt=performance.now();dialogueArmed=true;sprintOutside=false;sprintBoundary=Math.min(r.width,r.height)/2;
      if(camera&&!menuStick&&settings.cameraMode==='swipe'&&!edit){setAxis(0,0);}else move(x,y);return true;
    }
    function end(normal=false){if(current===null)return;
      const latch=runReady&&normal===true&&canControl()&&!edit&&profile==='wow'&&settings.autoRunButton;
      clearRunHint();
      if(dialogueStick()&&!normal)clearDialoguePulse();if(id==='move'&&profile==='cyberpunk'&&!menuMode&&!edit){sprintOutside=false;e.classList?.remove('sprint-edge');if(sprintTimer!==null){clearTimeout(sprintTimer);sprintTimer=null;if(!nodes.get('cp_sprint')?.dataset.hold)btn(10,0);}}active.delete(current);current=null;clearTimeout(swipeTimer);swipeTimer=null;
      if(latch){autoRunning=true;setAxis(0,-1);e.classList?.add('run-locked');}
      else if(isWoW()&&id==='move'&&autoRunning&&settings.wowSteerRun&&!edit&&normal)setAxis(0,-1);else{if(id==='move'&&autoRunning)stopAuto();setAxis(0,0);}if(drivingStick()){knob.style.transition=normal?'transform '+wowNum('cpWheelReturnMs',120,0,300)+'ms ease-out':'none';knob.style.transform='rotate(0deg)';}else{knob.style.transition='';knob.style.transform='';}if(floatStyle){e.style.left=floatStyle[0];e.style.top=floatStyle[1];floatStyle=null;}if(edit)save();}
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
  const gameplayLabels={"cp_aim":"Aim / block","cp_jump":"Jump","cp_use":"Interact / reload","cp_dash":"Dodge / dash","cp_crouch":"Crouch","cp_sprint":"Sprint","cp_scan":"Scanner / hacking","cp_gadget":"Combat gadget","cp_weapon":"Weapon / quick access","cp_heal":"Use healing item","cp_menu":"Pause","cp_view":"Game menu","cp_fire":"Fire (hold and drag)","cd_handbrake":"Handbrake","cd_exit":"Exit vehicle (hold)","cd_camera":"Switch camera","cd_menu":"Pause","cd_view":"Game menu"};
  const spokeButtons=[12,15,13,14];
  function makeControl(spec){const [id,code,originalLabel,,,,icon]=spec;const label=gameplayLabels[id]||originalLabel;const stick=code==='stick';const e=make('button','ctrl'+(stick?' stick':''),stick?'':label);e.type='button';e.setAttribute('aria-label',label); const knob=stick?make('span','knob'):null;if(knob){e.append(knob);setIcon(knob,'compass',label);}else setIcon(e,icon||(id==='autorun'?'run':id),label);
    paintAction(e,id);
    if(id==='wow_friend'||id==='wow_enemy'){e.classList.add('shortcut-label');e.textContent=id==='wow_friend'?'Ally / LB':'Enemy / RB';}
    if(id==='cd_combined'){e.classList.add('combined-pedal');e.innerHTML='<span class="combined-label combined-gas">GAS</span><span class="combined-track"><span class="combined-neutral"></span><span class="combined-thumb"></span></span><span class="combined-label combined-brake">BRAKE / R</span>';e.style.setProperty('--pedal-position','50%');e.dataset.pressure='0';}
    if(id==='mn_shoulders'||id==='mn_triggers'||id==='wow_modboth'||(typeof code==='string'&&code.startsWith('shortcut:'))){e.classList.add('shortcut-label');e.textContent=id==='mn_shoulders'?'LB+RB':id==='mn_triggers'?'LT+RT':id==='wow_modboth'?'LT+RT':label;}
    nodes.set(id,e);hud.append(e);if(['menu_move','menu_scroll','mn_a','mn_b'].includes(id)){const l=make('span','menulabel',({'menu_move':'NAV','menu_scroll':'SCROLL','mn_a':'OK','mn_b':'BACK'})[id]);e.append(l);}
    
    if(id==='cp_aim'||id==='cp_scan')e.setAttribute('aria-pressed','false');if(stick){bindStick(e,id,knob);return;}
    if(code==='auto')autoNode=e;
    const route={down:null,move:null,end:null};
    const down=ev=>{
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
        if(cpGameplay())cpTapCandidate=null;if(isCyber()&&!menuMode&&['cp_menu','cp_view','cd_menu','cd_view'].includes(id))reset('native-menu');
        if(profile==='cyberpunk'&&!menuMode&&id==='cp_scan')clearCpTap();
        const latch=profile==='cyberpunk'&&!menuMode&&((id==='cp_scan'&&settings.cpScanToggle!==false)||(id==='cp_aim'&&settings.cpAimToggle!==false));
        const radial=profile==='cyberpunk'&&!menuMode&&id==='cp_weapon';
        const started=performance.now(),sx=ev.clientX,sy=ev.clientY;
        if(id==='cp_sprint'){clearTimeout(sprintTimer);sprintTimer=null;}
        const lookEligible=profile==='witcher'?['wt_fast','wt_strong','wt_dodge','wt_interact','wt_item'].includes(id):profile==='cyberpunk'?['cp_aim','cp_jump','cp_dash','cp_use','cp_gadget','cp_weapon','cp_crouch','cp_heal','cp_fire','cp_scan'].includes(id):profile==='cyberdrive'&&['cd_handbrake','cd_radio','cd_scan'].includes(id);
        const g=lookEligible&&!radial?beginButtonLook(ev):null;
        if(latch){if(id==='cp_aim')setCpAim(!cpAimLatched);else{clearCpTap();setCpScan(!cpScanLatched);}}
        else{cancelDigitalRelease(binding);btn(binding,1);e.classList.add('held');if(id==='cp_aim'||id==='cp_scan')e.setAttribute('aria-pressed','true');}
        if(radial){move=v=>{if(performance.now()-started>=180||contextMode==='radial')cameraAxis(...radialVector(v.clientX-sx,v.clientY-sy,wowNum('cpRadialTravel',65,40,100)));};release=()=>{btn(binding,0);cameraAxis(0,0);e.classList.remove('held');};}
        else{move=v=>moveButtonLook(g,v);release=v=>{endButtonLook(g);if(!latch){if(id==='cp_fire'){btn(binding,cpGestureFire?1:0);}else if(id!=='cp_sprint'||sprintTimer===null){if([0,1,2,3,8,9,12,13,14,15].includes(binding))releaseDigital(binding,started,v?.type==='pointerup');else btn(binding,0);}e.classList.remove('held');if(id==='cp_aim'||id==='cp_scan')e.setAttribute('aria-pressed','false');}if(id==='cd_exit'&&settings.cpExitSwitch&&v?.type==='pointerup'&&performance.now()-started>=700&&Math.hypot(v.clientX-sx,v.clientY-sy)<20){switchAfterExit?.();}};}
      }
      const end=v=>{route.move=route.end=null;active.delete(p);delete e.dataset.hold;e.removeEventListener('pointermove',onmove);e.removeEventListener('pointerup',onend);e.removeEventListener('pointercancel',onend);e.removeEventListener('lostpointercapture',onend);release(v);};
      const onmove=v=>{if(v.pointerId===p){v.preventDefault();v.stopPropagation();move(v);}};
      const onend=v=>{if(v.pointerId===p){if(v.type!=='pointerup'){if(id==='cp_aim')clearCpAim();if(id==='cp_scan')clearCpScan();}v.stopPropagation();active.delete(p);end(v);}};
      route.move=onmove;route.end=onend;active.set(p,end);e.addEventListener('pointermove',onmove);e.addEventListener('pointerup',onend);e.addEventListener('pointercancel',onend);e.addEventListener('lostpointercapture',onend);
    };route.down=down;buttonRoutes.set(e,route);e.addEventListener('pointerdown',down);
    e.addEventListener('contextmenu',ev=>ev.preventDefault());
    // Prevent the overlay button gestures from also reaching the game's
    // document-level touch handlers. No listeners are added to the game surface.
    for(const type of ['touchstart','touchmove','touchend','touchcancel']) e.addEventListener(type,ev=>ev.stopPropagation(),{passive:true});
  }
  const foreverSteps=[
    ['AddOns at character select','Check AddOns at character select. Use one action bar editor. Note any controller bindings before changing them.'],
    ['Connect movement','Open the toolbar. Tap Power to connect and the eye to show controls. Test walking and jumping somewhere safe.'],
    ['Fit the touch controls','Push the left joystick past its top edge until the lock appears. Lift to run and tap to stop. Jump and Use are on the right. It replaces those four positions and sizes and turns off mirroring. Undo restores the previous layout. Stream resolution stays unchanged.'],
    ['Clear the lower corners','In WoW Edit Mode, if available, duplicate your layout. Keep chat above the stick, bags along the bottom center, and the quest list short below the minimap. Place health and target frames above the middle. Save a separate layout.'],
    ['Set up action bars','In Gamepad options, check Action Bars and HUD Modifier. Leave the bottom right clear for the Warrior bar. Keep direct-tap abilities just inside the right-hand controls. Check Jump and Interact against the bindings below.'],
    ['Warrior action bars','Open Settings → Warrior action bars & Esc. Match the keys in WoW. Test each key before hiding your in-game bars.'],
    ['Check touch and bags','Tap an action, drag the camera, then drag an item between empty bag spaces. Hold still and release on an NPC to check right-click. If unsupported, use Interact for the NPC. Avoid testing with consumables.'],
    ['Verify and save','Move with your left thumb while tapping abilities with your right. Check quests, bags and chat for overlap. Save your in-game layout and recheck after reconnecting. Finish closes this guide.']
  ];
  const foreverPositions={move:[11,78,1.12],jump:[94,77,1.1],interact:[94,57,1.05],autorun:[82,47,.9]};
  function foreverLayout(s,undo){
    const keys=['leftHanded','autoRunButton','wowInteract'];
    if(undo&&!s.foreverUndo)return false;
    const old=s.foreverUndo;
    if(!undo)s.foreverUndo={positions:{},controlScales:{},flags:Object.fromEntries(keys.map(k=>[k,s[k]??null]))};
    for(const [id,[x,y,size]] of Object.entries(foreverPositions)){
      for(const field of ['positions','controlScales']){
        const map=s[field]||(s[field]={});
        if(undo){
          const value=old[field]?.[id];
          if(value==null)delete map[id];else map[id]=value;
        }else{
          s.foreverUndo[field][id]=map[id]??null;
          map[id]=field==='positions'?[x,y]:size;
        }
      }
    }
    if(undo){
      for(const k of keys){if(old.flags?.[k]==null)delete s[k];else s[k]=old.flags[k];}
      delete s.foreverUndo;
    }else Object.assign(s,{leftHanded:false,autoRunButton:true,wowInteract:true});
    return true;
  }
  // Keep the four known-good mobile imports available during a stream.
  function createEuiCopy(host,onOpen){
    const parts=["!EUI_TJvuZjUnq4)k9pq6GngBJ4PqcKKjxczi(M02x6iSfynNqYvsCaHH)7DLKnymj3fYDDA7m5jWRKwP9B3Vv7Qn3QIqFLivubN3U3TQaKEDbb(z6cgZ8zgwJ3CRYlcjG5jPze1GvPSfzKSKBvHiCwMGRGz47HgWye1CIK85B(mNQhkXZjMH6IkekQM6MyiQGHxtKWF7adq5Aq0fdUpzW4BvXijH9qPW(JssgDhS5Ov8Z6g0Z8V1CV2T6T1OgnwoJOpn10ulE(LQ5htzHHgL1gvCQQ4SM6OdAQiDH6e1IFNwvQPJxVTgdleTqr6ZOp)mwM9OEnJmeK2Xi9cgwPOP7egu6roFHe3hlnBEmIMk4psFMW997zvxgmQXhMqwPTd4zp6Trkno9l7LANEeQapzqgvFNiJ8iH4cxIrQCXsZutoqLpufEu3wNSy6ufmsnOicLm6HpnyyYbyrBJuhqeuHMNzpgWoqu0z8eNNoJmfVGP7Bu8gtKpHJNWkpznSxpRa1de5yXsUrTrO54vWhklrj28vIqJzol2yWzzu(m7OETqsXYhlWPgjL40mq0Lujj1AQDqJV5QRtSyLzREsIl2pAa6YrpD)jHyNQlY3Q6ZzmlEm0qtTyqogsaeIsPYugXAkteYmI0TuRP6eCoV1Vgh5uv1o)O50AdPQKCHGjKJHP2nS3XdC1RnqFZaD6zov2dFLIlTLD2p4OCmHk00ZnHgBBDPx9Is3THvMNzXX(1eywxC7AcmljoWPOCS6Yk03cAkHuFhrNlYmFnyvb1nQZgGb37Sdr3lKZXmJXoHbhigvb5ra)uxiPqI5pXXT6Ly51TGW4xGAeBibLyWlZnoBp5WpSj5iOICCPt5Fd6r43JEe0GEe(EOhbihp)Fl2rqf7Oeqs(GF8s8JGg8J2Xn4hTpMFm05nOQccZQ67WZOPMImqYDmk0SkT5HM40Z2MR7Ifsf5TTU46R7sQIGFRRmQ(kbsLsWFhh1(m4oW3W6CCrOaaTyUjVS964t7Uk)diJEhsg)4QQpUQQbv8DEvLpIMzX4ae3uNpm1NWqdcc5VuifPkB5WItSqwFVQ7O8Bw)weAkLPHwv2yl(3WSyQnL3rwEd5w7jg4aJ4S1p6MXwdNQlIdruaz6MmGc4MwjHAxxkv9LKSV3IKYA6t2vxEYrTm4CK2bDcgAGKjcLkz7bn7aq7uZE9entNBl33QRCcMPZVMqNLR5TBzPR6DH)DCUScXsISCob7zepa(gjMA2sWGkZAmZgJSlxJtf2Cn2BID5A8I65s1mzMTBa7AaWWUBUqMdvt4E1egTtnHDlZUwUKgQ6a(ylxBeo7fCfJmPC0R5UWYooBSUCl1pUCbnvDNsZDiLXo8K2oA3jnWB3jnWLCTwxJF4poz)Xb9N2a)Sq13f)cEf87)8OL37cTQErGgyvRxcR89AGvEhJvT)FAS27d9o(Xz(ahpDCeuUF76Vn3yIsSqMskFQhOCqjDowUUrzMDqlRLz0SPwOZbaTS47qtTaMEptxa)zvrXHaFBBnrl4mHTkO39lJ1YEZExugw(LKCYCZJwfIMGL9NnUY7u(9vvUOYV778t7(2uiyKT(8iukwzkj4nA2r2QPW80CH83Cp9x1N)o0rTFRFeJ9FCBDgHtKy2M62WzVSrabVcjLW1yxvRTqxpA8n)XO7to)tBDiIj6RoSn09WeQLqlej05KMy63ApTni(kGEzr152(ta84Ns4uC4pDe2qXIRtXSVKk0RYyYCkpJuYZm9dcvdUXYHLvdnOedp(vw6GuPywvNmRgb9(qGirRxkcTU8B)W49zZsecMMwOgwVFSHhslR1ZyvBFDCAaOXq5(Nd5BtZhAbjiZy2rVxQTy5jG2xOTpEKhAzoy2jctNpUS0Icc)pxkKSmZmChLNYj2wNHk01W8v3rvkyZDj5ONpV87Y3Jss(RfeLEe)cgn9ldTLXdlfId0um7M5fqEBxf2Pmt0QPbbiN5xjYT)na", "!EUI_TF1wZPXnu4FrPZEb2fepbeW2JnXPM1Xt7lze7ka1iKOsIyt84)79CK2vSlUEMKoPZ0h6tG(K0rNRFNZ(81MCYxzAdxjLPJU20JypUNb)S(GqGlROw6ZxBIZjk4CAEfZm7PsXHkwvX1MmcTQsjnWjsYiZecMzhtZU)QPkLOs9OCbvs3W0Oe6tkR2nHQ)OYWTC)LgskRpiUQpzVIlTGuNo7dfZU7AZaIMj(yn4KBlkUDbijYtYOr4VhLzrJEbTHdwUGBp(ptijjJEXjfVcIQsoHjPReoJmoHSfS7jc(3(gvJi9iRWJbNlL8f2X2MbUPKUJbytpHLJxOa9SDoA4vMJAjVujxY)gtMMnc3tEy3DQhnYy3kZEAjxUXfLgqOYYTkDHcFnLKbkzk(eFIB4RCEcWpizqed2jJy2QESrBkypzrJk2HwaOw((5bGRzhxXLOcLefuv8oHWwgPKjTojNGV5KnZcgbyNkDftFNm6xgKm6eWfiqAlGjiqVwaJbGCmGevd4CfOTdw2guGX9RxGcloREbkO486fOq6pyeMy58MBPGlhuyUUuWEjeVc5lHOvo5(gKtXQwh7TIuj)FK6F1ivFYQdRxFQQQpzIF9POu4iVrmkj6)cXO2(7S(N5VZYpZFNn8m)9G()mC45EIU4EeJf9u1QNP4vkmESK02m6)6bMXwOPLFXtNNq(ZUiDOmJiF9KZd6siEKE0GU691jNTyQhqkU9J3D1fxw0HRUnmYw)UKOKAc73f7O9ZiBz8nBTY4868ZnJf73srZ2D0uILBfS5kP17YWJHTYw9hSsl)RNTdWnFWyv7GcOFgQh4s9Y7bELDRmjft3X2GoWf0NUST2dou)gxOvpEVlhQ5Oll1kHaB50NSv5td7b2ofsfoZ2YihmHovlThbJ3jiaDQGAm8Ya4GAP)7qgFxP8DMvfJo8l00koWYCIzjoTf875AWt9Pz3vC10X34uLtBovjuUCjIU51IjBAERyYk)l9IJHZBUlXAp0qC31BB(DU3WgxI8DUInpgAed9nt9axCoaAmdXhoZNQeUr96loBD48XdB5(A)2HOoUrGDTdAGITdAGNnqMS)gU0fQIiw)ciZe57ycOsfD0cE3hVVdj8Q(LHNZVm8odDlRRy8zGq09ebJddg1zZuLwcotiODWaOVMB490DWuElyqVg3OGKQDpFojaWZl)CPA3kQ1zIpc0mip6bPTMt2J4gR6VLNihR4Uz28U1HTqXYWKbdAQctIhG5o9bbJ1FX9tg1IZipZZf65ZVelRArFN7qxUNje1Ogp82k9cfunHN)kOfJXPnRd1pjF)1pT5Rss887G4NS57VUO5gnIjk7hKeifuDn2zZh3HgGgbFNtgGGXUBDYTtAq7QI(uCNk6ZRDQiKK5zbH7mVJdYJDvth64bET2NaCEgyNMEr(sp0OvwOW58d76BVKTNQPwL2fZ65By3H0Wn9GBvBZBqanyzP5blRxCWY65Tm3qvZ5crJ7FqSldZnQvibOEDihOE9jA0ipqJq613xlkyRTN52sjAm39vO4rFDuzywq3hEkXbyV8Ja4e1p2TgIAADxRKOMzjApKG6MNDH317nOOBPL9qmK((gvjvSy582ypO0IQfllCPPvh0pq1Yt3p3F)A8F7wyApgqA0ZL2aTXCKkJfmDRUqPreddsWQO6JlTuRz8QvqIoNAz3qbcuJ7RxlpOnk9R)EpUegqswYUvko6vuf8Vh2YKxYRQyspPS)HBotAO(Qjnlf4AEcEL5ZNfnCm(iwWMoOzOhsdJF(zPsVJkqokd4uyykKJNM6Yfgg5wy1uUWjUnLvT115EgGsQXo1n3C3nDHNbTdpZ1qB3k)33UU1)pz7NuKHJ6w70q2HtLemYpGZKx0LkBypFsnEtF5zXBqO)gFIEdy7prht2C2tkbQTTCQ4QD7vABHBmWsboobAuEYSx(la", "!EUI_TA12snooq0VOzkFlxW5jsizGfMbQeZqTpQyRyRfhjxsYdKHI)9T7wYoMaBvmvTpz5tl1Q7tFr9lxBMK(lU2iusz8SRnjP2dnC4ZU26A83cML9Y1MWjPkyFArb3S85862cEr21MXPSIcL0G7yA6Y6AUzpxZV)QVlKI9SMxq9VFWAUKTTMokGZA2i(nxgoDkCZttBugHfmeyJJGFeslO)fl)r2Y1OynV(ocCAA2T3T(QVDjOLW0NLFjmiAgU8aUC8SxjJzVQ1WrBE5ZwnBUvAwHxQPs90Q72aRddOFwOu6cuwyuATkNHwW3vGBoovinG)csg3l5oVncs3QSw1EqACV0n5SAWF(AYOzK(Zbbp2bgtGXoWE9eNAvnaEyAoziD7M8Oepy)UNG7(g(oli8mW(SCnl3Iuk4GezgLmJ02w4CC9cvTsJbNuTm4RtD0ujUmMwUfxMqmwG)UiFFuQKduh56anoVw87FZ0fBShQ5ivncrxuZmgrEh4iGozniVLl051CYz3P0OIMtwZqrbEl0LbmddnoGZrtAg5FoG793e5lRiT2Ekus6wRCol)XsTQvsHZZCe9jHsinUHLlShKHbbZOGoTTB3TZWT)T8la)96RKhoiBErfZ(cwnK7wmmpg8KFjmITIAqRybr9tSdgNMHDF37tQNG5V3SCv2BYQhGIj1NnUlLooIIpqQl4bBz6F(r3gWELNx3uXa2lkIkN2PKwh7sPeJsffqCIvWx2B7tjte3eLJ8KmoH2BAfCi31g3FSl41Sd(8RX9OBSAUS0wjJdCP38cHDU65l5IYkRmA6SEQy1PgKFRNGhMcj0Vdt1ARfsofoN09hjbxSbdQYskrkgOI1aneoY)Z3WFg7)zo(ZKzeHcI0ScbxA9uIl76i8fcnWr)C56SRwC(nKnFu4BRTOBZvBfoUV2cUjx3iWLoME(jpjUeJNbjhvcYl0Xpp3k(fVxj(0LYJlrLC2iVscjnmoTHj51Z)tBnmD45U1x)e4ZdKYUY7pPg7DRUo18NTCzX8Y58kHSiJT1aPMrjFaNDIthpP)ksc7VIKJxrOlho6nm3N3cpBMRtaJUwWWC(5QbG3lbamd0zYNas3NVduERHEUik4d31N3QgtbfqndckzvI8hLCJb6rjvso2clkCylSFW2ZBQzwo9w9h1)()OvFCQS7OubzSR2TIZQTvZzAFHUl1fEDJzSdqN4l)bu0cCL0Xh3AMyF3Barou6n5ojz0P7GUkxjZ(O3oGAzltxYTVprmSNnNCSUio0tHUtDjyR1O923bnE27iW1mrXkn4debgKUdx)GOaA9noW1JIG6A85XY511d7obUdMq30H5PtcBT6P3ah6G)Mw9KTcEqJM55IBF4hKb0kfwVOKupAC3jefe5KqVeyuAlLfMKU(2BwIqY(GrOZaAyA7Hvh9PWqFJ(Jc8EwCIJXjbBGqZdvC5gGYxDC)iCgXT0KvtDO3b2HMjSuULptLE8MKEV0py0F6tLHJ6FRmAevCCgqo)pPS3nlWCwjQ0PPBzL(H18tCb)xRCVALe4gFRdByunarHu029sdmfs)gVqyGQSd(avjecDp4WkpxMxPGSAT018HURZBTk8Uw1TRfmOMXwpSgBS7QALdE7ffefHcUeMNy5(g7b4K8sLwWXgVoLHbW)Qv(4cGJYELoXWP7pyHgouf6jtdbdbsCIBgUZOsxYQCAg)9IwzjxjX2bzKZGGNVBN4zU54y5xWzqIDgro4)3U9F4uBtZXEclL89hGMnhritYJmMqURU1K9KIe4sf7rR0CUdhDW4Ho4fAwPsUwuarTtN3lkTciURKlu73cuUFcqG)6sRHz0mD((MgU7uoVydhAHv8a(mNBKoQ8rGpduUPfQxO5OFYvbo13cXG6ORHAKRC184bnzDE8P04nLSgzKVVtfw(TbF6C1RUb5WQmbR(Q9nqDiguHhLQXjza)ZpN(R)l", "!EUI_TNv3wTnoq4xL(c0ESDCCsexrOKfoaLSG3LUx1JITITo4iL1sUHqo8UVZmYj4emSnTL93EvKhlpAMVz(Mrsz1zMESplknsTs15GZmHm7Y5c4NPvff4JPClF1zg)EmnmVszQWC8DjfvPI04ZmrmEAQwzGze4ZoUOqyMjkf)YPhMybvoKxIVY3Nz(9kEP40eyUWN5hXQmIHfY7VNxMETDzHyeiTlk9OcUXit2imIntdIXv)6C9IdlkgH21eNQ7XUGlX1Hglu8jfKHbl5KkRvRUrMAZvrbGV5hul7eHml3wlStTWXGNivzQqqyFMQAgzSkFCs9WNVsVWOOpXNPlLcLLJ(OX3JLdpFVgeuqkmRuV49YsbHbigQxOCReV8xLg5ezH0UebVIf8LgYYCdprMMku742h78kuA4JspSyEox578RKczYTX5L6QS8ru0YPpeXgsUNzez45qa8mXYjsfHsDz36Eyey9xlVx48xWuXjEbpPuhlUZgtIs0vk7Jtm6aYmt06c0b38IGAmYbRxNZH8jyAYYKcHdf0LPB8kNv4efNdEHsymyAyUeXmpiMMEeF(5IPwNh4E(kmcIc6Z0v2lNEfxLjosxabcvMtNPsdUcXG9zLZP0UqwgFMyopfWzbK04GQe9SjClkQbsVwmIGnehTHg8HTYqG1RXl2KQmGjH5Cj6COTp8Y44lV4Qt)PtIjt3GGZWNchnKtqAphu3qm5Qi1IvQ8ExFYeyz4Wo0Wj4WqAihg27Ghin4WzIIrAyeAItYA4GbSP6sb4ka8mmBu96QxmMNbi7HLqQnMkfeWM3qYn5YcbmLhXoxsbM8STPoiAJPwpen1bDjdmWLJD50PgH9JQ3gDWUc)nfnZqgyEbVmNVBylCENWD58uiSbP)hC(9LZ79)lo)xiLVhl(YXNF8OFW2)2z7DEz2EyBD4dBTdF02K9WTi7(Fhj7Gair9t6PFYLx9FmsVF3)Tt6J3lsFy7KE)Fq6Fni9DzFCSBF9DzlikEqaMWfXYDK7Eh0cLRltHE2tyAXTZ0wxCjCvRFXlP9MmX4Nq5wR4UVwko61sX9ETuC)xlfp4vqXDrf779kO5bSRTCvIOLZS(DyZI70u0RTMIET1uS7t7c2EPU9S5yaRA(Z3NQL2sptJUD7O1ObENdAVEDNxS90l0lQLoxpxH8V9k2pBRGVMc5T0oVTg30khXglS)vKfsLT3nl0jC3SWwo4v77Y(FezHpGPHxibW(lag3Zotp)ot2PgdfjhYZ(70eCn2HfBS2ijaFNRMRlBUwQSGLE0XFi(4RqGRuumUwO7ErqEXDQqFQ(eBjee6V1z93hL0BTs641zRJqShkXD)GGoGkM7SHeNoAStVgkP5()aTuVfOLQ36pG0Z2na2d75Tb9I2YIAWG3l14UeeeH9coGcEdAEFSVNB54n3oY9Mg3Q763Sc9cfuGbE40uQTq9nYIxemtUwKc2eoUz8Jk0vPVjwxLK)Mpo(PSx2j0jakeQmB(f6uQqDLXQNHoPtSQtyiTtB76c2UcLEmJ8EO2b9zHmELvJZAksLt4W32hbTUWNjMjiKYGxTSbt4H6RkePevs3PS8Exu9HACVC7k6Ud8qv09FCJT(92urhQZtWPh7ZTv)eAIW)SifijF9jrbEHuBdFh(xOtUTocaIMklkAkcAIGpTByHUI)US7MxkMJgcVqMPAK6eYUd2kUYJM8Y1dbRxyTasJwFibq149dpqvcnk(8JtZqPkTsqsd8AM)8ZvqOlTKVOzLQrumMVeoENPd7WRocFUKNkRmQ(UBJhpCfvxM27cufVm565CLQtKhfBnuG23b(HWXfuq)URVvQoxRVfMFDBsQpE9PfVzZCmuJvmfijbsjxHl46)hcY2CzI)591RldwPqm)CYHi)ei7qZjZkxMbDwMl42K8vU4O74mpkPddZeHvCiCMOu4ZQfYlTsEXPZMRlTUQ(qrybLRu7Fp8ha"];
    const key='cloudtouch.eui.thumb18.lastCopy';
    const dock=make('section','eui-copy'),note=make('div'),row=make('div','fg-row');
    dock.hidden=true;dock.setAttribute('aria-label','Right-thumb v18 codes');
    note.setAttribute('role','status');
    let last=0,busy=false;
    try{const n=Number(localStorage.getItem(key));if(Number.isInteger(n)&&n>=1&&n<=4)last=n;}catch{}
    const start=action('Copy EUI codes · v18',()=>{
      if(profile!=='wow'||edit)return;
      reset('eui-copy');panel.hidden=true;onOpen();dock.hidden=false;
    });
    start.setAttribute('aria-label','Copy EUI codes');
    const buttons=parts.map((code,i)=>{
      const n=i+1;
      const button=action(String(n),async()=>{
        if(busy||dock.hidden||profile!=='wow')return;
        busy=true;
        try{
          await navigator.clipboard.writeText(code);
          last=n;
          try{localStorage.setItem(key,String(n));}catch{}
          highlight();
          note.textContent='Copied '+n+'/4 · Paste and activate in EUI';
        }catch{
          note.textContent='Copy failed. Retry or use the app’s EUI tab.';
        }finally{busy=false;}
      });
      button.setAttribute('aria-label','Copy EUI part '+n);
      row.append(button);return button;
    });
    const close=action('×',()=>{dock.hidden=true;});
    close.setAttribute('aria-label','Close EUI codes');
    row.append(close);dock.append(note,row);host.append(dock);
    for(const type of ['pointerdown','pointermove','pointerup','pointercancel','touchstart','touchmove','touchend','touchcancel','click'])dock.addEventListener(type,e=>e.stopPropagation());
    function highlight(){
      buttons.forEach((b,i)=>b.classList.toggle('suggested',i===last));
    }
    highlight();
    note.textContent=last?'Last copied '+last+'/4 · Tap a part to copy':'EUI v18 · Tap a part to copy';
    function render(){
      start.hidden=profile!=='wow';start.disabled=edit;
      if(start.hidden||edit||!panel.hidden)dock.hidden=true;
    }
    return {start,render};
  }
  function createForeverGuide(host,onLayout){
    let open=false,mini=false,right=false;
    const card=make('section','forever-guide'),title=make('strong'),detail=make('div'),info=make('div','fg-info');
    card.hidden=true;card.setAttribute('aria-label','WoW Forever setup');
    let lastStep=-1;
    const row=make('div','fg-row'),nav=make('div','fg-row');
    const start=action('WoW Forever setup · 1360 × 640',()=>{
      if(profile!=='wow'||edit)return;
      reset('forever-guide');open=true;mini=false;lastStep=-1;panel.hidden=true;onLayout(false);render();
    });
    const move=action('Swap side',()=>{right=!right;render();});
    const fold=action('Hide',()=>{mini=!mini;lastStep=-1;render();});
    const close=action('Close',()=>{open=false;render();});
    const apply=action('Apply preset',()=>{
      if(profile!=='wow')return;
      reset('forever-layout');foreverLayout(settings,!!settings.foreverUndo);save();onLayout(true);render();
    });
    const jump=n=>{if(profile!=='wow')return;settings.foreverStep=Math.max(0,Math.min(foreverSteps.length-1,n));save();render();};
    const prev=action('Back',()=>jump(index()-1));
    const next=action('Next',()=>{if(index()===foreverSteps.length-1){open=false;jump(0);}else jump(index()+1);});
    const index=()=>Number.isInteger(settings.foreverStep)&&foreverSteps[settings.foreverStep]?settings.foreverStep:0;
    const select=make('select');select.setAttribute('aria-label','Forever setup step');
    foreverSteps.forEach(([name],i)=>{const o=make('option','',(i+1)+' · '+name);o.value=String(i);select.append(o);});
    select.addEventListener('change',()=>jump(Number(select.value)));
    row.append(move,fold,close);nav.append(prev,next);card.append(row,select,title,detail,info,apply,nav);host.append(card);
    for(const type of ['pointerdown','pointermove','pointerup','pointercancel','touchstart','touchmove','touchend','touchcancel','click'])card.addEventListener(type,e=>e.stopPropagation());
    function render(){
      if(profile!=='wow'||edit)open=false;
      start.hidden=profile!=='wow';start.disabled=edit;
      if(!panel.hidden)open=false;card.hidden=!open;if(card.hidden)return;
      const i=index(),step=foreverSteps[i];if(lastStep!==i){card.scrollTop=0;lastStep=i;}
      card.classList.toggle('fg-right',right);card.classList.toggle('fg-mini',mini);
      fold.textContent=mini?'Setup '+(i+1)+'/'+foreverSteps.length:'Hide';
      for(const el of [move,close,select,title,detail,nav])el.hidden=mini;
      select.value=String(i);title.textContent='Step '+(i+1)+' of '+foreverSteps.length;
      detail.textContent=step[1];prev.disabled=i===0;next.textContent=i===foreverSteps.length-1?'Finish':'Next';
      apply.hidden=mini||i!==2||!!settings.ctBar;apply.textContent=settings.foreverUndo?'Undo preset':'Apply 1360 × 640 preset';
      const labels=['A','B','X','Y','LB','RB','LT','RT','View','Menu','LS','RS','↑','↓','←','→'];
      info.textContent=i===1?(enabled?'Virtual controller connected':'Virtual controller disconnected')+(visible?' · HUD visible':' · HUD hidden'):
        i===2?(settings.foreverUndo?'Preset applied · undo available':'Cloud Touch overlay only'):
        i===4?'Jump A · Interact '+labels[interactIndex()]:
        i===5&&settings.ctBar?activeSlots().map(i=>slotLabel(i)).join(' / '):'';
      if(settings.ctBar&&i===2){detail.textContent='Warrior bar active. Use Move controls to position individual buttons. Disable the bar to restore the previous layout.';info.textContent=activeSlots().length+' abilities · right thumb';}
      if(settings.ctBar&&settings.ctNative&&(i===2||i===5)){
        detail.textContent='Import the Right-thumb preset in EUI and tap spells on Action Bar 1.';
        info.textContent='Cloud Touch controls movement and Esc.';
      }
      info.hidden=mini||!info.textContent;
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
  // Only change the selected video for this explicit toolbar request.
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
      stream.getVideoTracks()[0].addEventListener('ended',close);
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
  function createThumbZones(host){
    const zones=[],keys='1234567890-=ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    let drag=null,timer;
    const binding=i=>keys.includes(settings.thumbKeys?.[i])&&settings.thumbKeys[i].length===1?settings.thumbKeys[i]:(i<12?keys[i]:i===12?'F':'G');
    function stop(){
      clearTimeout(timer);
      if(drag)cameraAxis(0,0);
      drag=null;
    }
    stopThumb=stop;
    function drive(){
      if(!drag)return;
      const now=performance.now();
      drag.left-=Math.max(0,now-drag.at)*Math.hypot(drag.vx,drag.vy);
      drag.at=now;clearTimeout(timer);
      if(drag.left<=0||!canControl()){stop();return;}
      const dx=drag.x-drag.startX,dy=drag.y-drag.startY;
      const dist=Math.hypot(dx,dy),radius=wowNum('thumbTravel',36,18,80);
      const gain=dist>4?Math.min(1,(dist-4)/(radius-4))/dist:0;
      drag.vx=dx*gain*(settings.invertX?-1:1);
      drag.vy=dy*gain*(settings.invertY?-1:1);
      cameraAxis(drag.vx,drag.vy);
      const speed=Math.hypot(drag.vx,drag.vy);
      if(speed)timer=setTimeout(stop,drag.left/speed);
    }
    function zone(i,x,y,w,h){
      const el=make('div','thumb-zone'),camera=i<0;
      el.setAttribute('aria-label',camera?'Center right camera':'Direct slot '+(i+1));
      el.addEventListener('pointerdown',e=>{
        e.preventDefault();e.stopPropagation();
        if(!canControl()||edit||e.button!==0)return;
        if(!camera){keyPress(binding(i))(true);return;}
        if(drag)return;
        el.setPointerCapture(e.pointerId);
        drag={id:e.pointerId,startX:e.clientX,startY:e.clientY,vx:0,vy:0,at:performance.now(),left:wowNum('thumbMs',500,150,1500)};
      });
      if(camera){
        el.addEventListener('pointermove',e=>{
          if(drag&&drag.id===e.pointerId){drag.x=e.clientX;drag.y=e.clientY;drive();}
        });
        for(const t of ['pointerup','pointercancel','lostpointercapture'])el.addEventListener(t,e=>{if(drag?.id===e.pointerId)stop();});
      }
      for(const t of ['touchstart','touchmove','touchend','click','contextmenu'])el.addEventListener(t,e=>{if(e.cancelable)e.preventDefault();e.stopPropagation();},{passive:false});
      host.append(el);zones.push({el,i,x,y,w,h});
    }
    zone(-1,252,312,344,232);
    for(let i=0;i<12;i++)zone(i,410+(2.5-i%6)*76,118+(Math.floor(i/6)-.5)*76,70,70);
    zone(12,470,341,62,62);zone(13,470,265,62,62);
    function render(){
      const active=profile==='wow'&&settings.ctNative&&settings.ctBar&&!edit&&enabled&&visible&&panel?.hidden&&!nativeSurfaceMode();
      const rect=host.getBoundingClientRect(),s=Math.min(innerWidth/1360,innerHeight/640);
      for(const {el,i,x,y,w,h} of zones){
        const cam=i<0;
        el.hidden=!active||!(cam?settings.thumbCamera:settings.thumbDirect)||(!cam&&settings.thumbOff?.[i]);
        if(el.hidden){if(cam)stop();continue;}
        const scale=s*wowNum('thumbScale',1,.8,1.2);
        const cx=innerWidth/2-(rect.left||0)+(x+wowNum('thumbX',0,-100,100))*scale;
        const cy=innerHeight/2-(rect.top||0)+320*s-(y+wowNum('thumbY',0,-100,100))*scale;
        Object.assign(el.style,{left:cx+'px',top:cy+'px',width:w*scale+'px',height:h*scale+'px',borderRadius:cam?'10px':'50%'});
        el.classList.toggle('guide',!!settings.thumbGuide);
        el.textContent=settings.thumbGuide?(cam?'Camera':binding(i)):'';
      }
    }
    function editor(container){
      const slot=make('select'),key=make('select');
      for(let i=0;i<14;i++){
        const o=make('option','',i<12?'Main '+(i+1):'Items '+(i-11));o.value=String(i);slot.append(o);
      }
      for(const k of ['Off',...keys]){const o=make('option','',k);o.value=k;key.append(o);}
      slot.setAttribute('aria-label','Direct slot');key.setAttribute('aria-label','Direct key');
      const refresh=()=>{const i=Number(slot.value);key.value=settings.thumbOff?.[i]?'Off':binding(i);};
      slot.value='0';refresh();slot.addEventListener('change',refresh);
      key.addEventListener('change',()=>{
        const i=Number(slot.value);
        settings.thumbOff={...settings.thumbOff,[i]:key.value==='Off'};
        if(key.value!=='Off')settings.thumbKeys={...settings.thumbKeys,[i]:key.value};
        save();render();
      });
      container.append(slot,key);
    }
    return {render,editor};
  }
  function mount(){
    if(root||!document.body)return;
    root=make('div');root.id='wow-touch-host';root.style.cssText='position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
    const sh=root.attachShadow({mode:'open'});const css=make('style');css.textContent=`
      *{box-sizing:border-box;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;font-family:system-ui,sans-serif}button{-webkit-tap-highlight-color:transparent;touch-action:none;cursor:pointer}button svg{width:62%;height:62%;pointer-events:none;filter:drop-shadow(0 1px 1px #000)}
.utility,.utility-shade,.utility-grid{position:absolute;pointer-events:auto}
      .thumb-zone{position:absolute;transform:translate(-50%,-50%);pointer-events:auto;touch-action:none;display:grid;place-items:center;z-index:2}
      .thumb-zone.guide{background:#24465099;border:1px dashed white;color:white;font:600 13px system-ui}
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
      :host(.wow-simple) .hud .utility{background:#26292b55;border-color:#ced1d455}
      :host(.cyber-simple) .ctrl,:host(.cyber-simple) .rune{background:#0c1722;border:1px solid #8bc0ca;box-shadow:none;border-radius:50%;color:#e3f6fc}
      
      :host(.cyber-simple) .ctrl.held,:host(.cyber-simple) .rune.on{background:#203e4c;border-color:#d4f8ff;opacity:1!important;box-shadow:none}
      
      .promptLabel{display:none;pointer-events:none;position:absolute;bottom:2px;left:50%;transform:translateX(-50%);font:650 9px/1.15 system-ui,sans-serif;letter-spacing:.015em;color:#f0f7fc;background:#0c1722;border-radius:3px;padding:0 2px;white-space:nowrap;text-shadow:none}
      :host(.cyber-labels) .ctrl.hasPrompt .promptLabel{display:block}
      :host(.cyber-labels) .ctrl.hasPrompt>svg{width:48%;height:48%;transform:translateY(-3px)}
      :host(.cyber-labels) .ctrl.hasPrompt .menulabel{display:none}
      :host(.cp-firing) .hud::after{content:'RT';position:absolute;right:12px;top:46%;color:#fff;background:#954b30cc;border-radius:4px;padding:4px 6px;font-size:11px;pointer-events:none}
      .dialogueSelectHint{display:none}:host(.cyber-simple) .dialogueSelectHint{display:block;position:absolute;bottom:-12px;font-size:9px;line-height:11px;white-space:nowrap;color:#fff;pointer-events:none;text-shadow:0 1px 2px #000}
      :host(.cyber-simple) .knob{background:#32616e;border:1px solid #9acbd4}
      :host(.cyber-simple) .ctrl.sprint-edge{border-color:#8ee6b0;box-shadow:0 0 9px #8ee6b077}
      :host(.cyber-simple) .ctrl.drive-wheel{background:#0c172255;border-color:#8bc0ca55}
      :host(.cyber-simple) .drive-wheel .knob{width:94%;height:94%;border:0;background:transparent;transform-origin:50% 50%;box-shadow:none}
      :host(.cyber-simple) .drive-wheel .knob svg{width:100%;height:100%;opacity:1;scale:var(--wheel-visual,1)}
      :host(.cyber-simple) .ctrl.combined-pedal{border-radius:14px;background:#14242cdd;border:1px solid #9bc8d0;display:flex;flex-direction:column;align-items:center;justify-content:space-between;padding:3px 2px;overflow:hidden;touch-action:none}.combined-label{font-size:10px;line-height:1.1;font-weight:700;white-space:nowrap;pointer-events:none}.combined-gas{color:#a9e4cb}.combined-brake{color:#f0b5aa}.combined-track{position:relative;width:50%;flex:1;min-height:12px;margin:4px 0;background:linear-gradient(#64a68866 0 46%,#aebac344 46% 54%,#ad756966 54%);border-radius:8px;pointer-events:none}.combined-neutral{position:absolute;top:50%;width:100%;height:1px;background:#b3c2cb}.combined-thumb{position:absolute;left:50%;top:var(--pedal-position,50%);width:145%;height:10px;border:1px solid #d3eaf0;border-radius:5px;background:#6f9ca8;transform:translate(-50%,-50%);pointer-events:none}.combined-forward .combined-thumb{background:#5ba881}.combined-back .combined-thumb{background:#b77b70}.combined-pedal .combined-track::after{content:'';position:absolute;left:0;right:0;height:calc(var(--pedal-pressure,0%) / 2);border-radius:6px;pointer-events:none}.combined-forward .combined-track::after{bottom:50%;background:#69d39a99}.combined-back .combined-track::after{top:50%;background:#e48b7b99}.combined-thumb{z-index:1}.combined-pedal.combined-forward::after,.combined-pedal.combined-back::after{content:attr(data-pressure) '%';position:absolute;left:0;right:0;top:50%;transform:translateY(-50%);font-size:10px;font-weight:800;color:#fff;text-shadow:0 1px 3px #000;pointer-events:none}
      .context-hint{position:absolute;top:45px;left:50%;transform:translateX(-50%);color:#e4f5fa;background:#0c1722bf;border-radius:4px;padding:3px 7px;font-size:10px;pointer-events:none;white-space:nowrap;z-index:2}
      .pedal-fill{position:absolute;inset:0;border-radius:inherit;pointer-events:none;background:linear-gradient(to top,#66bd9a88 var(--pressure,0%),transparent 0);display:none}.analog-held .pedal-fill{display:block}.analog-held>svg,.analog-held>.promptLabel{z-index:1}
      :host(.cp-fade-extras) .hud.idle .ctrl:not(.secondary){opacity:var(--normal-opacity,.55)!important}
      :host(.cyber-simple) button svg{filter:none}
      :host(.cyber-simple) .runes{gap:5px}
      :host(.cyber-simple) .runes>.rune{width:36px;height:36px}
      :host(.cyber-simple) .panel{width:min(440px,92vw);top:48px;max-height:calc(100% - 56px)}
      :host(.witcher-simple) .ctrl,:host(.witcher-simple) .rune{border-radius:50%;background:#1a1917cc;border:1.5px solid #b6aaa0;color:#f0e6db;box-shadow:none}
      :host(.witcher-simple) .ctrl.held{background:#66332c;border-color:#e7a58e;opacity:1!important}
      :host(.witcher-simple) .knob{background:#897d72;border:1px solid #d0c2b1}
      :host(.witcher-simple) button svg{filter:none}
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
    `;sh.append(css);hud=make('div','hud');sh.append(hud);allConfig.forEach(makeControl);
    function iconButton(icon,label,fn){const e=make('button','rune');e.type='button';setIcon(e,icon,label);
      let touch=null,lastTouch=-Infinity;
      e.addEventListener('touchstart',ev=>{if(e.disabled||ev.changedTouches.length!==1)return;const t=ev.changedTouches[0];touch={id:t.identifier,x:t.clientX,y:t.clientY};ev.stopPropagation();},{passive:true});
      e.addEventListener('touchcancel',()=>{touch=null;},{passive:true});
      e.addEventListener('touchend',ev=>{const t=Array.from(ev.changedTouches).find(v=>touch&&v.identifier===touch.id);if(!t)return;const d=Math.hypot(t.clientX-touch.x,t.clientY-touch.y);touch=null;if(ev.cancelable)ev.preventDefault();ev.stopPropagation();lastTouch=performance.now();if(!e.disabled&&d<12)fn();},{passive:false});
      e.addEventListener('click',ev=>{if(performance.now()-lastTouch<450){ev.preventDefault();return;}if(!e.disabled)fn();});return e;}
    // Anchor to the centered 1360 x 640 stream, independently of the HUD safe insets.
    const shade=make('div','utility-shade'),grid=make('div','utility-grid');
    const packPath='M11 8V6Q16 1 21 6V8M7 27V12Q7 8 12 8H20Q25 8 25 12V27Q16 30 7 27ZM7 13Q16 19 25 13M14 15V19H18V15M11 23H21V28M7 17H4V25H7M25 17H28V25H25';
    function utility(label,path,run){
      const button=iconButton('grid',label,()=>{if(canControl()&&!edit&&!bag.hidden)run();});
      button.className='utility';button.innerHTML=spellOutline(['','#f5f5f2',path]);return button;
    }
    function shortcut(key){closeUtilities();keyPress(key)(true);}
    const bag=utility('Toggle all bags',packPath,()=>shortcut('B'));
    const menu=utility('Micro menu','M6 9H26M6 16H26M6 23H26',()=>{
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
    const thumb=createThumbZones(hud);
    syncUtilities=()=>{
      thumb.render();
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
    function syncToolbar(){setToolbarExpanded(bar,toolbarToggle,toolbarExpanded);modeHint.hidden=visible||!panel.hidden||!toolbarExpanded;}
    const power=iconButton('power','Connect controller',()=>{toggle(!enabled);toolbarExpanded=false;sync();});
    const eye=iconButton('eye','Hide controls / native touch',()=>{reset();edit=false;visible=!visible;hud.hidden=!visible;hud.classList.remove('editing');panel.hidden=true;toolbarExpanded=false;sync();});
    const gear=iconButton('gear','Touch settings',()=>{reset('settings');panel.hidden=!panel.hidden;toolbarExpanded=false;sync();});const vehicleButton=iconButton('car','Switch Cyberpunk driving layout',()=>{if(profile==='cyberpunk'||profile==='cyberdrive')switchProfile(profile==='cyberpunk'?'cyberdrive':'cyberpunk');});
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
    let mirror=null,selectedVideo=null;
    async function openWindow(retry=false){
      if(pip.disabled)return;
      notice.hidden=true;retryGame=null;
      const {video,canvas}=mirror?.active?{video:mirror.video}:gameSurface();
      if(!video){
        if(!canvas?.captureStream||document.pictureInPictureEnabled===false)
          return message('No compatible game video. Keep Safari open.');
        message('Preparing floating video…');
        mirror=canvasPlayer(canvas,sh,()=>message('Tap to open the floating video',openWindow),
          ()=>message('This player cannot float. Keep Safari open.'));
        return;
      }
      if(video.readyState<2||video.paused)return message('Wait for the game to play, then try again.');
      const result={};
      selectedVideo=video;reset('pip');pip.disabled=true;
      try{
        if(await floatGame(video,document,retry,result)){
          toolbarExpanded=false;syncToolbar();
        }else if(result.reason==='SecurityError'||result.reason==='Locked'){
          mirror?.close();
          message(result.reason==='Locked'?'The player locked the video setting.':'Picture in Picture is blocked for this page.');
        }else if(!retry&&video.requestPictureInPicture){
          message('Tap to retry Picture in Picture',()=>openWindow(true));
        }else{
          mirror?.close();message('Picture in Picture failed · '+(result.reason||'No window opened'));
        }
      }finally{pip.disabled=false;}
    }
    const pip=iconButton('grid','Picture in Picture',openWindow);

    pip.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="4" width="20" height="16" rx="3"/><path d="M6 8l4 4m-4 0h4V8"/><rect x="13" y="12" width="6" height="5" rx="1"/></svg>';
    function leaving(){
      const video=liveGame(selectedVideo)&&floating(selectedVideo,document)?selectedVideo:playingGame();
      selectedVideo=null;
      if(liveGame(video))lastGame={video,stream:video.srcObject};
      if(mirror?.active&&!floating(mirror.video,document)&&!pip.disabled)mirror.close();
      notice.hidden=true;retryGame=null;
    }
    function returning(){
      if(document.hidden)return;
      hitAt=-Infinity;layout();refreshFade();
      const last=lastGame;lastGame=null;
      if(last)replay(last);
    }
    document.addEventListener('visibilitychange',()=>document.hidden?leaving():returning());
    window.addEventListener('pagehide',()=>{leaving();mirror?.close();});
    window.addEventListener('pageshow',returning);
    bar.append(power,eye,vehicleButton,pip,gear);bar.append(toolbarToggle);sh.append(bar);
    panel=make('div','panel');panel.hidden=true;const head=make('div','line');head.append(make('h2','','Touch controls · v1.1.220'),iconButton('close','Close settings',()=>{panel.hidden=true;sync();}));panel.append(head);status=make('div','status');panel.append(status);
    const profileLabel=make('label','','Game / control profile');const profileSelect=make('select');profileSelect.setAttribute('aria-label','Game / control profile');for(const [value,label] of [['wow','WoW Forever'],['wowretail','WoW Retail'],['cyberpunk','Cyberpunk 2077 — On foot'],['cyberdrive','Cyberpunk 2077 — Driving']]){const o=make('option','',label);o.value=value;profileSelect.append(o);}profileSelect.value=profile;profileLabel.append(profileSelect);panel.append(profileLabel);
    const euiCopy=createEuiCopy(sh,sync);panel.append(euiCopy.start);
    const foreverGuide=createForeverGuide(sh,changed=>{
      if(changed){
        config=activeConfig();
        for(const k of ['leftHanded','autoRunButton','wowInteract'])if(controls[k])controls[k].checked=!!settings[k];
        layout();
      }
      sync();
    });
    const actionEditor=createActionEditor(()=>{for(const k of ['leftHanded','autoRunButton','wowInteract'])if(controls[k])controls[k].checked=!!settings[k];sync();});panel.append(actionEditor.host,foreverGuide.start);
    function switchProfile(p){if(!profiles.includes(p)||profile===p)return;reset('profile-switch');save();profile=p;wowUiMode=false;menuMode=false;contextMode='gameplay';menuNavMode='dialogue';profileSelect.value=p;settings=loadProfile(profile);config=activeConfig();extras=false;edit=false;hud.classList.remove('editing');for(const [k,e] of Object.entries(controls)){if(e.type==='checkbox')e.checked=!!settings[k];else e.value=settings[k];}save();layout();sync();}profileSelect.addEventListener('change',()=>switchProfile(profileSelect.value));switchAfterExit=()=>{if(profile==='cyberdrive')switchProfile('cyberpunk');};
    const controls={};const sliderReadouts=new Map();
    function slider(label,k,min,max,step,host=panel){const l=make('label','',label);const i=make('input');i.type='range';i.min=min;i.max=max;i.step=step;i.value=settings[k];i.setAttribute('aria-label',label);const readout=make('span','','');const refresh=()=>{readout.textContent=i.value;i.setAttribute('aria-valuetext',i.value);};sliderReadouts.set(k,refresh);refresh();i.addEventListener('input',()=>{refresh();settings[k]=Number(i.value);if(k==='swipeGain')settings.sensitivity=settings.swipeGain;if(['size','opacity','wowMoveSize','wowJumpSize','cpDriveStickSize','cpWheelOpacity','cpWheelVisualScale','cpCombinedHeight','cpCombinedWidth'].includes(k))layout();});i.addEventListener('change',save);l.append(readout,i);host.append(l);controls[k]=i;}
    slider('Control size','size',.65,1.4,.05);slider('Control opacity','opacity',.2,1,.05);
    function select(label,k,values,host=panel){const l=make('label','',label);const e=make('select');e.setAttribute('aria-label',label);for(const [value,text] of values){const o=make('option','',text);o.value=value;e.append(o);}e.value=settings[k];e.addEventListener('change',()=>{reset();settings[k]=e.value;save();layout();sync();});l.append(e);host.append(l);controls[k]=e;}
    const editRow=make('div','line');const editButton=iconButton('edit','Move controls',()=>{if(wowNativeUi())setWowUiMode(false);reset();edit=!edit;visible=true;hud.hidden=false;hud.classList.toggle('editing',edit);panel.hidden=true;sync();});const resetButton=iconButton('reset','Reset control positions',()=>{if(!confirm('Reset all control positions and sizes?'))return;reset();settings.positions={};settings.controlScales={};save();layout();});const editLabel=make('span','','Move / reset layout');editRow.append(editLabel,editButton,resetButton);panel.append(editRow);
    const scaleDetails=make('details');scaleDetails.append(make('summary','','Individual control layout'));const scaleSelect=make('select'),scaleRange=make('input'),scaleLabel=make('label','','Selected control size');scaleSelect.setAttribute('aria-label','Control to resize');scaleRange.type='range';scaleRange.min='.6';scaleRange.max='1.6';scaleRange.step='.05';scaleRange.setAttribute('aria-label','Individual control size');scaleLabel.append(scaleRange);const positionX=make('input'),positionY=make('input');for(const [i,min,max,label] of [[positionX,3,97,'Horizontal position'],[positionY,6,94,'Vertical position']]){i.type='range';i.min=min;i.max=max;i.step=1;i.setAttribute('aria-label',label);}const xLabel=make('label','','Horizontal position'),yLabel=make('label','','Vertical position');xLabel.append(positionX);yLabel.append(positionY);scaleDetails.append(scaleSelect,scaleLabel,xLabel,yLabel,action('Reset selected control',()=>{if(resetIndividualLayout(scaleSelect.value)){reset();save();layout();refreshScaleEditor();}}));layoutWarning=make('div','hint','Layout overlap check');scaleDetails.append(layoutWarning);panel.append(scaleDetails);scaleDetails.addEventListener('toggle',()=>root.classList.toggle('layout-preview',scaleDetails.open));function refreshScaleEditor(){const selected=scaleSelect.value;scaleSelect.replaceChildren();for(const [id,,label] of config){const o=make('option','',gameplayLabels[id]||label);o.value=id;scaleSelect.append(o);}if(config.some(c=>c[0]===selected))scaleSelect.value=selected;scaleRange.value=controlScale(scaleSelect.value);refreshPositionEditor();}function refreshPositionEditor(){const row=config.find(c=>c[0]===scaleSelect.value);if(!row)return;const p=displayPosition(row[0],row[3],row[4]);positionX.value=Math.round(Math.max(3,Math.min(97,p[0])));positionY.value=Math.round(Math.max(6,Math.min(94,p[1])));}scaleSelect.addEventListener('change',()=>{scaleRange.value=controlScale(scaleSelect.value);refreshPositionEditor();});for(const i of [positionX,positionY])i.addEventListener('input',()=>{if(setIndividualPosition(scaleSelect.value,Number(positionX.value),Number(positionY.value))){save();layout();}});scaleRange.addEventListener('input',()=>{if(setIndividualScale(scaleSelect.value,Number(scaleRange.value))){save();layout();}});
    function check(label,k,host){const l=make('label');const i=make('input');i.type='checkbox';i.checked=!!settings[k];i.addEventListener('change',()=>{reset();settings[k]=i.checked;config=activeConfig();save();layout();refreshFade();sync();});l.append(i,document.createTextNode(' '+label));host.append(l);controls[k]=i;}
    function group(label){
      const section=make('details');section.append(make('summary','',label));panel.append(section);return section;
    }
    const thumbGroup=group('Right thumb v18');
    thumbGroup.append(make('p','','Enable after importing v18. Match the keys in WoW. Items default to F and G. Use Off for empty slots. Close settings to see guides.'));
    check('Direct keys','thumbDirect',thumbGroup);
    check('Center-right camera','thumbCamera',thumbGroup);
    check('Alignment guides','thumbGuide',thumbGroup);
    thumb.editor(thumbGroup);
    for(const [name,k,value,min,max,step] of [['Half-turn time (ms)','thumbMs',500,150,1500,25],['Swipe distance (px)','thumbTravel',36,18,80,1],['Horizontal offset','thumbX',0,-100,100,1],['Vertical offset','thumbY',0,-100,100,1],['Grid scale','thumbScale',1,.8,1.2,.01]]){
      if(settings[k]==null)settings[k]=value;
      slider(name,k,min,max,step,thumbGroup);
    }
    const touch=group('Touch and camera');
    select('Camera mode','cameraMode',[['native','Native touch'],['screen','Screen swipe'],['swipe','Swipe pad'],['joystick','Camera stick']],touch);
    slider('Camera sensitivity','swipeGain',.4,4,.1,touch);
    check('Invert vertical look','invertY',touch);
    slider('Movement stick travel','moveTravel',.22,.55,.01,touch);
    check('Hold to right-click','wowHoldEnabled',touch);
    slider('Inventory hold (ms)','wowHoldMs',450,1000,50,touch);
    slider('Hold tolerance (px)','wowHoldTravel',8,20,1,touch);
    const wowSettings=group('WoW controls');
    check('Backpack and menu','ctUtilities',wowSettings);
    check('Auto-run','autoRunButton',wowSettings);
    const runHelp=make('p','','Push past the top edge for 0.32 s. Lift when the lock appears. Touch the joystick to stop.');
    wowSettings.append(runHelp);
    check('Steer while running','wowSteerRun',wowSettings);
    check('Show Interact','wowInteract',wowSettings);
    select('Interact controller button','wowInteractBinding',[['2','X'],['3','Y'],['1','B'],['11','RS click'],['10','LS click'],['4','LB'],['5','RB'],['12','D-pad up'],['13','D-pad down'],['14','D-pad left'],['15','D-pad right']],wowSettings);
    check('Fade idle controls','fadeControls',wowSettings);
    check('Left-handed layout','leftHanded',wowSettings);
    const foot=group('On foot');
    check('Tap to toggle aim','cpAimToggle',foot);
    check('Tap to toggle scanner','cpScanToggle',foot);
    check('Double-tap to fire','cpDoubleTapFire',foot);
    check('Always show Fire','cpFireAlways',foot);
    slider('Aim sensitivity','cpAimScale',.2,1,.05,foot);
    check('Sprint at joystick edge','cpSprintBoundary',foot);
    check('Drag combat controls to look','cpDragLook',foot);
    const drive=group('Driving');
    slider('Steering travel','cpSteerTravel',.35,1.8,.05,drive);
    slider('Steering response','cpSteering',1,2.5,.05,drive);
    slider('Throttle response','cpPedalCurve',.7,2,.05,drive);
    slider('Brake response','cpBrakeCurve',.5,2,.05,drive);
    check('Return to on-foot controls on exit','cpExitSwitch',drive);
    sh.append(panel);document.body.append(root);
    visible=true;hud.hidden=false;layout();

    const done=iconButton('check','Finish editing',()=>{reset();edit=false;toolbarExpanded=false;hud.classList.remove('editing');layout();sync();});done.classList.add('toolbar-done');done.hidden=true;bar.append(done);
    function sync(){euiCopy.render();syncUtilities();controls.ctUtilities.parentElement.hidden=!(profile==='wow'&&settings.ctNative&&settings.ctBar);actionEditor.render();foreverGuide.render();for(const refresh of sliderReadouts.values())refresh();refreshScaleEditor();root.classList.toggle('wow-native-ui',wowNativeUi());root.classList.toggle('cp-fade-extras',isCyber()&&settings.cpFadeExtras);syncToolbar();modeHint.textContent='Native touch · tap eye to resume';root.classList.toggle('settings-open',!panel.hidden);root.classList.toggle('cyber-simple',isCyber());
      const wow=isWoW(),nativeLook=wow&&settings.cameraMode==='native';
      thumbGroup.hidden=!(profile==='wow'&&settings.ctNative&&settings.ctBar);wowSettings.hidden=!wow;foot.hidden=profile!=='cyberpunk';drive.hidden=profile!=='cyberdrive';
      controls.cameraMode.parentElement.hidden=!wow;
      controls.swipeGain.parentElement.hidden=controls.invertY.parentElement.hidden=nativeLook;
      controls.moveTravel.parentElement.hidden=!drive.hidden;
      controls.wowHoldEnabled.parentElement.hidden=!wow;
      controls.wowHoldMs.parentElement.hidden=controls.wowHoldTravel.parentElement.hidden=!wow||!settings.wowHoldEnabled;
      controls.wowInteractBinding.parentElement.hidden=!settings.wowInteract;
      runHelp.hidden=profile!=='wow'||!settings.autoRunButton;
      controls.wowSteerRun.parentElement.hidden=profile!=='wowretail'||!settings.autoRunButton;
      if(!fadingEnabled()||edit||!visible){hud.classList.remove('idle');clearTimeout(fadeTimer);fadeTimer=null;}vehicleButton.classList.toggle('on',profile==='cyberdrive');vehicleButton.setAttribute('aria-pressed',String(profile==='cyberdrive'));setIcon(vehicleButton,'car',profile==='cyberdrive'?'Switch Cyberpunk on-foot layout':'Switch Cyberpunk driving layout');power.classList.toggle('on',enabled);setIcon(power,'power',enabled?'Disconnect controller':'Connect controller');setIcon(eye,visible?'eye':'hidden',visible?'Native mouse / touch mode':'Resume gameplay controls');eye.setAttribute('aria-pressed',String(!visible));gear.classList.toggle('on',!panel.hidden);done.hidden=!edit;power.hidden=isCyber()&&enabled;vehicleButton.hidden=!isCyber()||!visible;root.classList.toggle('wow-simple',isWoW());update();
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
    profileSelect.addEventListener('change',handoff);
    handoff();
    sync();refreshFade();
    // Keep normal lifecycle input safety; never inspect or resume GFN prompts.
    window.addEventListener('pageshow',ev=>{if(ev.persisted)reset('bfcache-restore');});
    window.addEventListener('resize',()=>{reset('resize');layout();});
  }
  if(document.body)mount();else document.addEventListener('DOMContentLoaded',mount,{once:true});
})();
