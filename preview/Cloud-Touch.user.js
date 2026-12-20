// ==UserScript==
// @name         Cloud Touch — WoW / FPS / Action RPG
// @namespace    local.wow.touch
// @version      1.1.199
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
  // Page-realm WebRTC diagnostics and guarded explicit user-gesture mouse action.
  function installRtcProbe(win,clock=()=>performance.now()){
    const MAX_CHANNELS=32,MAX_WINDOWS=2048,WINDOW_MS=250,MAX_SHAPES=24,MAX_FRAME_EVENTS=1600;
    const knownLabels=new Set(['control_channel_reliable','control_channel_partially_reliable','control_channel_unreliable','input_channel_partially_reliable','custom_message_on_sctp_private_reliable','custom_message_on_sctp_private_partially_reliable','cursor_channel','rtcp_on_sctp_private','input','control','mouse','keyboard','gamepad']);
    const seen=new WeakMap(),peers=new WeakSet(),channels=[];
    const hooks={send:false,createDataChannel:false,setRemoteDescription:false};
    let capture=null,overflow=0,mouseObserver=null;
    const num=v=>Number.isSafeInteger(v)&&v>=0?v:null;
    const state=v=>['connecting','open','closing','closed'].includes(v)?v:'unknown';
    function refresh(dc,row){
      try{row.id=num(dc.id);row.state=state(dc.readyState);row.ordered=typeof dc.ordered==='boolean'?dc.ordered:null;row.negotiated=typeof dc.negotiated==='boolean'?dc.negotiated:null;row.maxPacketLifeTime=num(dc.maxPacketLifeTime);row.maxRetransmits=num(dc.maxRetransmits);}catch(_){}
    }
    function remember(dc,origin){
      if(!dc||(typeof dc!=='object'&&typeof dc!=='function'))return null;
      if(seen.has(dc)){const row=seen.get(dc);if(row)row.origins[origin]=true;return row;}
      if(channels.length>=MAX_CHANNELS){seen.set(dc,null);overflow++;return null;}
      let label='unknown';try{if(knownLabels.has(dc.label))label=dc.label;}catch(_){}
      const row={index:channels.length+1,label,id:null,state:'unknown',ordered:null,negotiated:null,maxPacketLifeTime:null,maxRetransmits:null,origins:{[origin]:true}};
      seen.set(dc,row);channels.push(row);refresh(dc,row);
      try{for(const type of ['open','close','closing'])dc.addEventListener(type,()=>refresh(dc,row));}catch(_){}
      return row;
    }
    function watchPeer(pc){
      if(!pc||peers.has(pc))return;
      peers.add(pc);try{pc.addEventListener('datachannel',ev=>{try{remember(ev.channel,'remote');}catch(_){}});}catch(_){}
    }
    function shape(data){
      if(typeof data==='string')return 'text-code-units:'+data.length;
      try{
        if(ArrayBuffer.isView(data))return 'binary-bytes:'+data.byteLength;
        if(data instanceof ArrayBuffer)return 'binary-bytes:'+data.byteLength;
        if(typeof win.Blob==='function'&&data instanceof win.Blob)return 'blob-bytes:'+data.size;
      }catch(_){}
      return 'other';
    }
    function countShape(map,k){if(map.has(k)||map.size<MAX_SHAPES)map.set(k,(map.get(k)||0)+1);else map.set('other-size',(map.get('other-size')||0)+1);}
    function note(dc,data,ok){
      const row=remember(dc,'send');if(!capture||!row)return;
      // Inspect only allowlisted binary input envelopes; never retain raw bytes.
      const t=Math.max(0,Math.round(clock()-capture.start));
      let a=capture.totals.get(row.index);if(!a){a={channel:row.index,successfulSends:0,failedSends:0,shapes:new Map(),firstMs:null,lastMs:null};capture.totals.set(row.index,a);}
      if(!ok){a.failedSends++;return;}
      a.successfulSends++;if(a.firstMs===null)a.firstMs=t;a.lastMs=t;
      const k=shape(data);countShape(a.shapes,k);
      const mouseCandidate=row.origins.local&&row.ordered===true&&row.maxPacketLifeTime===null&&row.maxRetransmits===null&&row.label!=='cursor_channel';
      const padCandidate=row.label==='input_channel_partially_reliable';
      if((mouseCandidate&&['binary-bytes:28','binary-bytes:36','binary-bytes:38'].includes(k))||(padCandidate&&k==='binary-bytes:54')){
        const frame=identifyInputFrame(data);
        const accepted=frame&&((mouseCandidate&&frame.kind.startsWith('mouse-'))||(padCandidate&&frame.kind==='gamepad-state'));
        const key=row.index+':'+(accepted?frame.kind:'unmatched')+':'+k;
        capture.frameCounts.set(key,(capture.frameCounts.get(key)||0)+1);
        if(accepted){
          // Keep every mouse event; keep only X state transitions for controller
          // traffic, so a continuous camera swipe cannot exhaust the event budget.
          const isPad=frame.kind==='gamepad-state';
          if(!isPad||capture.lastX.get(row.index)!==frame.xPressed){
            if(isPad)capture.lastX.set(row.index,frame.xPressed);
            if(capture.frameEvents.length<MAX_FRAME_EVENTS)capture.frameEvents.push({tMs:t,channel:row.index,...frame});
            else capture.omittedFrameEvents++;
          }
        }
      }
      const timeMs=Math.floor(t/WINDOW_MS)*WINDOW_MS,key=row.index+':'+timeMs;
      let b=capture.windows.get(key);
      if(!b){if(capture.windows.size>=MAX_WINDOWS){capture.omittedWindowSends++;return;}b={channel:row.index,timeMs,sends:0,shapes:new Map()};capture.windows.set(key,b);}
      b.sends++;countShape(b.shapes,k);
    }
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
      hooks.createDataChannel=hook(pc,'createDataChannel',original=>function(...args){const dc=Reflect.apply(original,this,args);try{watchPeer(this);remember(dc,'local');}catch(_){}return dc;});
      hooks.setRemoteDescription=hook(pc,'setRemoteDescription',original=>function(...args){try{watchPeer(this);}catch(_){}return Reflect.apply(original,this,args);});
      hooks.send=hook(win.RTCDataChannel?.prototype,'send',original=>function(...args){
        const dc=this;
        function transmit(packet){
          let result;
          try{result=Reflect.apply(original,dc,[packet]);}catch(error){try{if(capture)note(dc,packet,false);}catch(_){}throw error;}
          try{if(capture)note(dc,packet,true);else if(!seen.has(dc))remember(dc,'send');}catch(_){}
          return result;
        }
        try{
          const row=seen.get(dc);
          if(mouseObserver&&row?.origins.local&&row.ordered===true&&row.maxPacketLifeTime===null&&row.maxRetransmits===null&&row.label!=='cursor_channel'&&dc.readyState==='open'){
            const frame=identifyInputFrame(args[0]);
            if(mouseObserver(dc,frame,args[0],transmit)===true)return undefined;
          }
        }catch(_){}
        // Preserve original call arguments and native result/error.
        let result;try{result=Reflect.apply(original,dc,args);}catch(error){try{if(capture)note(dc,args[0],false);}catch(_){}throw error;}
        try{if(capture)note(dc,args[0],true);else if(!seen.has(dc))remember(dc,'send');}catch(_){}
        return result;
      });
    }catch(_){}
    function start(now){capture={start:now,totals:new Map(),windows:new Map(),omittedWindowSends:0,frameCounts:new Map(),frameEvents:[],lastX:new Map(),omittedFrameEvents:0};}
    function snapshot(){
      const plainShapes=map=>Object.fromEntries(map);
      const rows=channels.map(row=>({...row,origins:{...row.origins}}));
      return {format:'cloud-touch-rtc-metadata-v1',scope:'top-page-realm-only',hooks:{...hooks},windowMs:WINDOW_MS,channelLimit:MAX_CHANNELS,windowLimit:MAX_WINDOWS,channels:rows,untrackedChannels:overflow,
        totals:capture?Array.from(capture.totals.values(),a=>({...a,shapes:plainShapes(a.shapes)})):[],
        windows:capture?Array.from(capture.windows.values(),b=>({...b,shapes:plainShapes(b.shapes)})):[],
        omittedWindowSends:capture?.omittedWindowSends||0,
        inputVerification:{format:'gfn-input-frame-check-v1',counts:capture?Object.fromEntries(capture.frameCounts):{},events:capture?capture.frameEvents.map(e=>({...e,...(e.xy?{xy:[...e.xy],extent:[...e.extent]}:{})})):[],omittedEvents:capture?.omittedFrameEvents||0,eventLimit:MAX_FRAME_EVENTS,injection:!!mouseObserver},
        limitations:'Successful send means the local WebRTC API accepted a call, not server receipt. Size/timing alone are not proof of packet purpose; inputVerification records only matches to explicitly checked public reference formats. Workers, isolated worlds, iframes, cached methods and earlier connections may not be observable. Unknown labels are redacted. No raw packets, keyboard/text content or incoming messages are collected; matched mouse event type, button, rounded normalized position and X state transitions are retained.'};
    }
    function stop(){capture=null;}
    return {start,snapshot,stop,setMouseObserver(fn){mouseObserver=typeof fn==='function'?fn:null;}};
  }
  const rtcProbe=installRtcProbe(window);


  const key = 'wow-touch-settings-v7';
  const defaults = {size:1,opacity:.55,axisMode:'snapshot',positions:{},appearance:{},cameraMode:'screen',cameraOrigin:'floating',moveOrigin:'floating',sensitivity:2.2,swipeGain:2.2,swipeStop:50,swipeJitter:.7,deadzone:.06,curve:'linear',moveCurve:'linear',moveTravel:.34,invertX:false,invertY:false,isolateSticks:true,adaptiveCamera:true,lightweight:false,autoRunButton:true,leftHanded:false,fadeControls:false,verticalRatio:.8,wowSwipeThreshold:4,wowHoldMs:650,wowHoldEnabled:true,wowTargetControls:false,wowAbilityModifiers:false,wowModifierToggle:false,wowHoldTravel:12,wowMouseSlop:8,wowMoveSize:1,wowJumpSize:1,wowSteerRun:false,wowPrecision:true,wowHorizontalAssist:true,wowStrictCamera:false,wowInteract:true,wowInteractBinding:"2",wowLayoutPreset:"original",cpPrecision:true,cpStrict:true,cpThreshold:3,cpStop:45,cpAimScale:.70,cpTurnBoost:1.2,cpAimToggle:true,cpScanToggle:true,cpDragLook:true,cpSprintBoundary:true,cpDoubleTap:260,cpDoubleTapFire:true,cpMoveZone:.43,cpTapDistance:100,cpRadialTravel:65,cpFireAlways:false,minimumTapMs:0,cpSteering:1.65,cpSteerTravel:0.65,cpSteerDead:0.035,cpSteerComp:0,cpSteerAdaptive:true,cpWheelFilter:false,cpWheelResponse:.10,cpWheelOuterBoost:0,cpWheelReturnMs:120,cpWheelOpacity:0,cpWheelVisualScale:1,cpCombinedDead:.08,cpCombinedHeight:1,cpCombinedWidth:1,cpPedalCurve:1,cpBrakeCurve:.8,cpBrakeTravel:.75,cpBrakeDead:.04,cpHipGain:.85,cpHorizontalAssist:true,cpHipStop:25,cpHudQuiet:false,cpFadeExtras:false,cpExitSwitch:false,cpDriveStickSize:2,cpPromptLabels:true};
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
  let stamp = performance.now(), enabled = false, polls = 0, installed = false, edit = false, visible = false;
  let slot = 0, root, hud, status, panel, diagnostics, modeButton;
  let fadeDeadline=0;let autoRunning=false, autoNode, layoutStatus, lab=false, labReadout, labButton, fadeTimer, previousPollAt=null, pollInterval=null, labPeaks=[0,0,0,0], labButtons=new Set();
  const wheelMode=false,chatMode=false;
  const wowNativeUi=()=>isWoW()&&wowUiMode;
  const canControl=()=>!document.hidden&&!nativeSurfaceMode()&&(lab||(enabled&&visible&&(!panel||panel.hidden)));
  const fixedProfile=()=>isWoW()||isCyber();
  let stickEvents=0, nonzeroReads=0, peak=[0,0,0,0], pendingAxisAt=null, lastReadDelay=null, maxReadDelay=0;
  // Opt-in bounded local diagnostics: rounded stream-relative touch positions and routing decisions.
  // No page content, identifiers, URLs, typed text, account data, or networking.
  const DIAG_KEY='cloud-touch-diagnostics-v2', DIAG_MAX=20*60*1000, DIAG_INTERVAL=2000;
  const problemTypes=['general','steering-test-start','steering-test-end','steering-lag','pedal-control','camera-lag','camera-direction','movement','missed-button','menu-dialogue','touch-accuracy','unexpected-ui','stream-stutter','layout'];
  let recording=null, report=null, recordTimer=null, recordRefresh=()=>{}, markerType='general', checkpointState='';
  const round=n=>Math.round(n*100)/100;
  try{const saved=JSON.parse(localStorage.getItem(DIAG_KEY)||'null');if(saved?.format==='cloud-touch-diagnostics-v2'&&Array.isArray(saved.samples)&&saved.samples.length<=605){report=saved;checkpointState='Recovered locally';}}catch(_){}
  const histogram=()=>Array(7).fill(0);
  const limits=[8,16,33,50,100,250];
  function histAdd(h,v){const i=limits.findIndex(n=>v<=n);h[i<0?limits.length:i]++;}
  function eventClock(stamp,now){if(!Number.isFinite(stamp)||stamp<0)return {kind:'missing'};let t=stamp,epoch=false;if(t>1e12&&Number.isFinite(performance.timeOrigin)){t-=performance.timeOrigin;epoch=true;}const age=now-t;return {t,epoch,age,kind:age<0?'future':age>=1000?'over1000':'valid'};}
  function latestChangedTouch(ev,id){const ts=ev.changedTouches||[];for(let i=ts.length-1;i>=0;i--)if(ts[i]&&ts[i].identifier===id)return ts[i];return null;}
  function latestPointerSample(ev){let samples=[];try{samples=ev.getCoalescedEvents?.()||[];}catch(_){}let latest=ev;for(const sample of samples)if(sample&&sample.pointerId===ev.pointerId&&Number.isFinite(sample.timeStamp)&&Number.isFinite(sample.clientX)&&Number.isFinite(sample.clientY)&&(!Number.isFinite(latest.timeStamp)||sample.timeStamp>latest.timeStamp))latest=sample;return {sample:latest,count:samples.length,used:latest!==ev};}
  function noteSteerTiming(b,stamp,now,previous,source,coalesced=0,used=false){const c=eventClock(stamp,now),a=b.steerTimestampAnomalies;if(source==='touch')b.steerTouchMoves++;else if(source==='pointer'){b.steerPointerMoves++;b.steerCoalescedEvents+=coalesced;if(used)b.steerLatestSampleUsed++;}if(previous&&now>=previous.now)histAdd(b.steerArrivalGapHistogram,now-previous.now);if(c.epoch)a.epochConverted++;if(c.kind!=='valid')a[c.kind]++;else{b.steerEventAgeCount++;b.steerEventAgeSum+=c.age;b.steerEventAgeMax=Math.max(b.steerEventAgeMax,c.age);histAdd(b.steerEventAgeHistogram,c.age);if(previous?.t!=null){const gap=c.t-previous.t;if(gap<0)a.regressed++;else if(gap===0)a.duplicate++;else histAdd(b.steerEventGapHistogram,gap);}}return {now,t:c.kind==='valid'?c.t:null};}
  function newBucket(){return {polls:0,nonzeroPolls:0,pollGapMax:0,pollGapHistogram:histogram(),axisReadSamples:0,axisReadSum:0,axisReadMax:0,axisReadHistogram:histogram(),axisUpdatesBeforePoll:0,stickChanges:0,cameraChanges:0,cameraReversals:[0,0],cameraSaturated:0,axisPeak:[0,0,0,0],axisAbsSum:[0,0,0,0],axisSamples:[0,0,0,0],buttonPresses:Array(17).fill(0),buttonPolls:Array(17).fill(0),buttonPressesSeen:Array(17).fill(0),missedPresses:Array(17).fill(0),buttonReleases:Array(17).fill(0),buttonHoldTotalMs:Array(17).fill(0),buttonFirstReadTotalMs:Array(17).fill(0),buttonFirstReadMaxMs:Array(17).fill(0),screenClaims:0,screenStarts:0,screenTaps:0,screenUnclaimedEnds:0,screenMultiTouch:0,screenSwipeEnds:0,screenSwipeTimeMs:0,screenSwipeDistancePx:0,screenSwipeFirstClaimMs:0,cancelEvents:0,resetEvents:0,maxHeld:0,loopDelayMs:0,axisChannels:[{count:0,sum:0,max:0,histogram:histogram()},{count:0,sum:0,max:0,histogram:histogram()}],claimHistogram:histogram(),cameraStopHistogram:histogram(),cameraStops:{},cameraAxisSaturated:[0,0],cancelByControl:{camera:0,move:0,look:0,button:0},resetReasons:{},swipeHandlerMaxMs:0,isolatedCameraTouches:0,isolatedCameraEvents:0,isolatedControlEvents:0,blockedCompatibilityEvents:0,mixedTouchEvents:0,nativeUiStarts:0,steerSamples:0,steerEvents:0,steerHandlerSum:0,steerHandlerMax:0,steerEventAgeCount:0,steerEventAgeSum:0,steerEventAgeMax:0,steerPollCount:0,steerPollSum:0,steerPollMax:0,steerOverwritten:0,steerReversals:0,pedalSamples:[0,0],pedalAbsSum:[0,0],steerJitterFiltered:0,steerNeutral:0,steerFullLock:0,cameraAimedChanges:0,cameraAimedSaturated:0,cameraFiringChanges:0,cameraFiringSaturated:0,cpFireRecognized:0,sprintBoundaryActivations:0,steerEventAgeHistogram:histogram(),steerArrivalGapHistogram:histogram(),steerEventGapHistogram:histogram(),steerTimestampAnomalies:{missing:0,future:0,over1000:0,regressed:0,duplicate:0,epochConverted:0},steerTouchMoves:0,steerPointerMoves:0,steerCoalescedEvents:0,steerLatestSampleUsed:0,pedalFloatingStarts:0,pedalDirectStarts:0};}
  function recordConfig(){return {profile,interactionTuning:Object.fromEntries(['wowHoldEnabled','wowHoldMs','wowHoldTravel','leftHanded','cpScanToggle','cpFireAlways','cpDoubleTapFire','cpMoveZone','cpTapDistance','cpRadialTravel','cpSprintBoundary','cpDragLook','moveTravel','moveCurve','cpWheelFilter','cpWheelResponse'].map(k=>[k,settings[k]])),minimumTapMs:wowNum('minimumTapMs',0,0,120),wowNativeUi:wowNativeUi(),menuMode,contextMode,menuNavMode,...(profile==='witcher'?{wtPrecision:settings.wtPrecision,wtThreshold:settings.wtThreshold,wtStop:settings.wtStop,wtVertical:settings.wtVertical,wtMoveTravel:settings.wtMoveTravel,wtDragLook:settings.wtDragLook,wtStrict:settings.wtStrict}:{}),cpCombinedPedal:profile==='cyberdrive',cpCombinedDead:settings.cpCombinedDead,cpCombinedHeight:settings.cpCombinedHeight,cpCombinedWidth:settings.cpCombinedWidth,sprintControl:'forward-boundary-pulse',cpPedalCurve:settings.cpPedalCurve,cpBrakeCurve:settings.cpBrakeCurve,cpBrakeTravel:settings.cpBrakeTravel,cpBrakeDead:settings.cpBrakeDead,pedalOrigin:'center-zone-floating',steeringTiming:'timestamp-and-arrival',cpWheelReturnMs:settings.cpWheelReturnMs,cpWheelOpacity:settings.cpWheelOpacity,cpWheelVisualScale:settings.cpWheelVisualScale,cpHipGain:settings.cpHipGain,cpHorizontalAssist:settings.cpHorizontalAssist,cpHipStop:settings.cpHipStop,cpHudQuiet:settings.cpHudQuiet,cpFadeExtras:settings.cpFadeExtras,cpExitSwitch:settings.cpExitSwitch,moveOrigin:settings.moveOrigin,cameraMode:settings.cameraMode,axisMode:settings.axisMode,swipeGain:settings.swipeGain,cpPrecision:settings.cpPrecision,cpStrict:settings.cpStrict,cpThreshold:settings.cpThreshold,cpStop:settings.cpStop,cpAimScale:settings.cpAimScale,cpTurnBoost:settings.cpTurnBoost,cpAimToggle:settings.cpAimToggle,cpDragLook:settings.cpDragLook,cpDoubleTap:settings.cpDoubleTap,cpSteering:settings.cpSteering,cpPromptLabels:settings.cpPromptLabels,cpSteerTravel:settings.cpSteerTravel,cpSteerReferenceSize:settings.cpSteerReferenceSize??settings.size,cpSteerDead:settings.cpSteerDead,cpSteerComp:settings.cpSteerComp,cpSteerAdaptive:profile==='cyberdrive'?!!settings.cpWheelFilter:settings.cpSteerAdaptive,cpWheelFilter:!!settings.cpWheelFilter,cpWheelResponse:settings.cpWheelResponse,cpWheelOuterBoost:settings.cpWheelOuterBoost,steeringControl:profile==='cyberdrive'?'wheel':'stick',cpDriveStickSize:settings.cpDriveStickSize,verticalRatio:settings.verticalRatio,wowSwipeThreshold:settings.wowSwipeThreshold,wowSteerRun:settings.wowSteerRun,wowPrecision:settings.wowPrecision,wowStrictCamera:false,wowHorizontalAssist:settings.wowHorizontalAssist,wowInteract:settings.wowInteract,wowInteractBinding:interactIndex(),deadzone:settings.deadzone,swipeStop:settings.swipeStop,swipeJitter:settings.swipeJitter,adaptiveCamera:!!settings.adaptiveCamera,invertX:!!settings.invertX,invertY:!!settings.invertY,isolateSticks:!!settings.isolateSticks,layoutPreset:settings.wowLayoutPreset,chatMode,wheelMode,size:settings.size,opacity:settings.opacity,moveSize:settings.wowMoveSize,jumpSize:settings.wowJumpSize,fadeControls:!!settings.fadeControls,layout:config.map(([id,,label,x,y,w])=>({id,label,position:settings.positions[id]||[x,y],defaultSize:w,scale:controlScale(id)}))};}
  function routeLog(type,x,y,extra={}){if(!recording||!isWoW())return;const r=recording;if(r.touchRouting.length>=3000){r.touchRoutingOmitted++;return;}const b=hitStream();r.touchRouting.push({tMs:Math.round(performance.now()-r.start),type,mode:wowNativeUi()?'native-ui':'gameplay',xy:b&&Number.isFinite(x)&&Number.isFinite(y)?[Math.round((x-b.left)/b.width*100),Math.round((y-b.top)/b.height*100)]:null,...extra});}
  function recordButton(i,v){if(!recording)return;const r=recording,b=r.bucket,now=performance.now();if(v>0&&buttons[i].value<=0){b.buttonPresses[i]++;r.press[i]={at:now,seen:false};}else if(v<=0&&buttons[i].value>0){const p=r.press[i];if(p){b.buttonReleases[i]++;b.buttonHoldTotalMs[i]+=now-p.at;if(!p.seen)b.missedPresses[i]++;}r.press[i]=null;}}
  function recordPoll(now){if(!recording)return;const r=recording,b=r.bucket;b.polls++;if(r.lastPoll!==null){const gap=now-r.lastPoll;b.pollGapMax=Math.max(b.pollGapMax,gap);histAdd(b.pollGapHistogram,gap);}r.lastPoll=now;if(r.steerPending!=null){const d=Math.max(0,now-r.steerPending);b.steerPollCount++;b.steerPollSum+=d;b.steerPollMax=Math.max(b.steerPollMax,d);r.steerPending=null;}if(profile==='cyberdrive'&&!menuMode){for(let j=0;j<2;j++){b.pedalSamples[j]++;b.pedalAbsSum[j]+=buttons[6+j].value;}}if(axes.some(v=>Math.abs(v)>.01))b.nonzeroPolls++;if(r.axisPending!==null){const d=Math.max(0,now-r.axisPending);b.axisReadSamples++;b.axisReadSum+=d;b.axisReadMax=Math.max(b.axisReadMax,d);histAdd(b.axisReadHistogram,d);r.axisPending=null;}for(let j=0;j<2;j++){if(r.channelPending[j]!==null){const d=Math.max(0,now-r.channelPending[j]),c=b.axisChannels[j];c.count++;c.sum+=d;c.max=Math.max(c.max,d);histAdd(c.histogram,d);r.channelPending[j]=null;}}for(let i=0;i<17;i++)if(buttons[i].value>0){b.buttonPolls[i]++;const p=r.press[i];if(p&&!p.seen){b.buttonPressesSeen[i]++;p.seen=true;const d=Math.max(0,now-p.at);b.buttonFirstReadTotalMs[i]+=d;b.buttonFirstReadMaxMs[i]=Math.max(b.buttonFirstReadMaxMs[i],d);}}b.maxHeld=Math.max(b.maxHeld,active.size);for(let i=0;i<4;i++){const v=Math.abs(axes[i]);b.axisPeak[i]=Math.max(b.axisPeak[i],v);b.axisAbsSum[i]+=v;b.axisSamples[i]++;}}
  function recordAxis(i,x,y){if(!recording)return;const r=recording,b=r.bucket;b.stickChanges++;if(i===0&&profile==='cyberdrive'&&!menuMode){if(r.steerPending!=null)b.steerOverwritten++;else r.steerPending=performance.now();if(x&&r.steerDirection&&Math.sign(x)!==r.steerDirection)b.steerReversals++;if(x)r.steerDirection=Math.sign(x);else r.steerDirection=0;}const ch=i===2?1:0;if(r.channelPending[ch]===null)r.channelPending[ch]=performance.now();if(r.axisPending!==null)b.axisUpdatesBeforePoll++;else r.axisPending=performance.now();if(i===2){b.cameraChanges++;if(profile==='cyberpunk'&&(x||y)){if(buttons[6].pressed){b.cameraAimedChanges++;if(Math.hypot(x,y)>=.98)b.cameraAimedSaturated++;}if(buttons[7].pressed){b.cameraFiringChanges++;if(Math.hypot(x,y)>=.98)b.cameraFiringSaturated++;}}[x,y].forEach((v,j)=>{if(Math.abs(v)>.15&&Math.abs(axes[2+j])>.15&&Math.sign(v)!==Math.sign(axes[2+j]))b.cameraReversals[j]++;});if(Math.hypot(x,y)>=.98)b.cameraSaturated++;if(Math.abs(x)>=.98)b.cameraAxisSaturated[0]++;if(Math.abs(y)>=.98)b.cameraAxisSaturated[1]++;}}
  function videoStats(r){try{let video=null,area=0;for(const el of document.querySelectorAll('video')){const rect=el.getBoundingClientRect();if(rect.width*rect.height>area){area=rect.width*rect.height;video=el;}}if(!video){r.lastVideo=null;return null;}const q=typeof video.getVideoPlaybackQuality==='function'?video.getVideoPlaybackQuality():null;const total=q?.totalVideoFrames??null,dropped=q?.droppedVideoFrames??null,now=performance.now(),prev=r.lastVideo;const same=prev&&prev.el===video&&prev.total!==null&&total!==null&&prev.dropped!==null&&dropped!==null&&total>=prev.total&&dropped>=prev.dropped;const dt=same?now-prev.at:0;const frames=same?total-prev.total:null,drop=same?dropped-prev.dropped:null;const valid=!!same&&dt>=1000&&dt<=3000&&!document.hidden&&!video.paused&&!prev.paused&&prev.active;r.lastVideo={el:video,total,dropped,at:now,paused:video.paused,active:!document.hidden};return {width:video.videoWidth,height:video.videoHeight,readyState:video.readyState,paused:video.paused,totalFrames:total,droppedFrames:dropped,intervalFrames:frames,intervalDropped:drop,counterIntervalMs:same?round(dt):null,fpsSampleValid:valid,observedFps:valid?round(frames*1000/dt):null};}catch(_){r.lastVideo=null;return null;}}
  // Local heuristic analysis only: never change settings or send telemetry.
  function analyzeRecent(samples){
    const last=samples[samples.length-1], rows=[];
    const eligible=s=>s&&s.enabled&&!s.lab&&!s.pageHidden&&!s.sessionBlocked&&!s.settingsOpen&&!s.editing&&!s.chatMode&&!s.wheelMode;
    const same=s=>s.profile===last.profile&&s.axisMode===last.axisMode&&s.cameraMode===last.cameraMode&&s.dragMode===last.dragMode&&s.menuMode===last.menuMode&&s.contextMode===last.contextMode&&s.menuNavMode===last.menuNavMode&&s.swipeGain===last.swipeGain;
    if(eligible(last)){for(let i=samples.length-1;i>=0&&rows.length<5;i--){const s=samples[i];if(!eligible(s)||!same(s)||s.resetEvents>0||s.intervalMs>4000)break;if(s.intervalMs>=1000)rows.unshift(s);}}
    const total=k=>rows.reduce((n,s)=>n+(Number(s[k])||0),0);
    const sumArray=k=>rows.reduce((n,s)=>n+(s[k]||[]).reduce((a,b)=>a+(Number(b)||0),0),0);
    const ms=total('intervalMs'), polls=total('polls'), press=sumArray('buttonReleases'), missed=sumArray('missedPresses'), reads=total('axisReadSamples');
    const axisMean=reads?Math.round(rows.reduce((n,s)=>n+(s.axisReadSamples||0)*(s.axisReadMean||0),0)/reads*10)/10:null;
    const video=rows.filter(s=>s.video?.fpsSampleValid&&s.video.intervalFrames>0), frames=video.reduce((n,s)=>n+s.video.intervalFrames,0), drops=video.reduce((n,s)=>n+(s.video.intervalDropped||0),0);
    const dropPct=frames?Math.round(drops/frames*1000)/10:null;
    const fps=video.length?Math.round(video.reduce((n,s)=>n+s.video.observedFps,0)/video.length):null;
    const steerPolls=total('steerPollCount'),steerEvents=total('steerEvents'),steerMean=steerPolls?round(total('steerPollSum')/steerPolls):null;
    const saturation=total('cameraChanges')?Math.round(total('cameraSaturated')/total('cameraChanges')*100):null;
    const findings=[];
    if(rows.length>=2){
      if(steerPolls>=5&&steerMean>=25)findings.push({code:'steering-poll-delay',evidence:'Mean steering axis-to-poll '+steerMean+' ms',proposal:'Compare reporting modes and stream conditions.'});
      if(missed>=2&&press>=5&&missed/press>=.1)findings.push({code:'missed-local-input',evidence:missed+' of '+press+' released presses not observed by local polling',proposal:'Test longer button pulses and compare the same action before changing bindings.'});
      if(polls>=5&&axisMean!==null&&reads>=5&&axisMean>=35)findings.push({code:'local-input-delay',evidence:'Mean axis-to-poll '+axisMean+' ms',proposal:'Compare controller reporting modes and reduce unnecessary event processing.'});
      if(polls>=5&&rows.filter(s=>s.pollGapMax>=150).length>=2)findings.push({code:'poll-gaps',evidence:'Repeated local poll gaps of at least 150 ms',proposal:'Compare with video stalls and check foreground state before changing input code.'});
      if(video.length>=2&&frames>=60&&dropPct>=3)findings.push({code:'video-drops',evidence:dropPct+'% dropped video frames in valid samples',proposal:'Compare stream settings and network conditions; this does not establish a controller bug.'});
      if(total('cameraChanges')>=20&&saturation>=60)findings.push({code:'camera-saturation',evidence:saturation+'% of camera updates at full radial output',proposal:'If turning feels too fast, test a lower swipe gain on the same profile.'});
    }
    return {profile:last?.profile||null,windowMs:ms,samples:rows.length,pollsPerSecond:ms?Math.round(polls*1000/ms):null,axisMeanMs:axisMean,steeringPollMeanMs:steerMean,steeringEventAgeMeanMs:total('steerEventAgeCount')?round(total('steerEventAgeSum')/total('steerEventAgeCount')):null,steeringHandlerMeanMs:steerEvents?round(total('steerHandlerSum')/steerEvents):null,steeringOverwritten:total('steerOverwritten'),steeringTimestampAnomalies:Object.fromEntries(['missing','future','over1000','regressed','duplicate','epochConverted'].map(k=>[k,rows.reduce((n,s)=>n+(s.steerTimestampAnomalies?.[k]||0),0)])),releasedPresses:press,missedPresses:missed,videoFps:fps,videoDropPct:dropPct,cameraSaturationPct:saturation,findings};
  }
  function buildReport(r,complete,reason){return {format:'cloud-touch-diagnostics-v2',scriptVersion:'1.1.199',complete,reason,durationMs:Math.round(performance.now()-r.start),samplePeriodMs:DIAG_INTERVAL,histogramUpperBoundsMs:limits,initial:r.initial,final:recordConfig(),configChanges:r.configChanges,markers:r.markers,sessionEvents:r.sessionEvents||[],touchRouting:r.touchRouting||[],touchRoutingOmitted:r.touchRoutingOmitted||0,mouseTransport:rtcProbe.snapshot(),samples:r.samples,recentAnalysis:analyzeRecent(r.samples),unfinishedButtonPresses:r.press.map(p=>!!p),limitations:'Controller API polls and video statistics are local observations, not proof of remote input or end-to-end latency. Steering event timestamp age is a browser-clock estimate, not verified hardware or touch-delivery latency; invalid, future, >=1000ms and non-monotonic timestamps are counted separately. Touch events use the latest matching changedTouches entry; pointer coalescing is used only when a newer sample is exposed. Loop delay includes background throttling. Camera reversals can be intentional. Touch routing includes rounded stream-relative positions, local event types and routing decisions, not screenshots or remote input confirmation.'};}
  function persistReport(value){try{localStorage.setItem(DIAG_KEY,JSON.stringify(value));checkpointState='Saved on device';}catch(_){checkpointState='Local save unavailable; export before closing';}}
  function checkpoint(){if(recording){persistReport(buildReport(recording,false,'checkpoint'));recording.lastCheckpoint=performance.now();}}
  function sampleRecording(final=false){if(!recording)return;const r=recording,now=performance.now(),b=r.bucket,dt=now-r.lastSample;if(dt<5)return;const current=recordConfig(),signature=JSON.stringify(current);if(signature!==r.configSignature){if(r.configChanges.length<200)r.configChanges.push({tMs:Math.round(now-r.start),settings:current});r.configSignature=signature;}b.loopDelayMs=Math.max(0,dt-DIAG_INTERVAL);const view=window.visualViewport;let stream=null;try{const rect=streamBounds();if(rect)stream=[round(rect.width),round(rect.height)];}catch(_){}r.samples.push({tMs:Math.round(now-r.start),intervalMs:Math.round(dt),profile,contextMode,menuNavMode,enabled,lab,visible,dragMode:false,chatMode,wheelMode,menuMode,autoRunning,sessionBlocked:false,editing:edit,pageHidden:document.hidden,settingsOpen:!!panel&&!panel.hidden,axisMode:settings.axisMode,cameraMode:settings.cameraMode,swipeGain:settings.swipeGain,viewport:[innerWidth,innerHeight],visualViewport:view?[round(view.width),round(view.height),round(view.scale)]:null,streamSize:stream,streamRect:(()=>{const q=streamBounds();return q?[round(q.left),round(q.top),round(q.width),round(q.height)]:null;})(),orientation:innerWidth>innerHeight?'landscape':'portrait',...b,pollGapMax:round(b.pollGapMax),axisReadMean:b.axisReadSamples?round(b.axisReadSum/b.axisReadSamples):null,axisReadMax:round(b.axisReadMax),axisReadSum:undefined,axisPeak:b.axisPeak.map(round),axisAbsSum:b.axisAbsSum.map(round),buttonHoldTotalMs:b.buttonHoldTotalMs.map(round),buttonFirstReadTotalMs:b.buttonFirstReadTotalMs.map(round),buttonFirstReadMaxMs:b.buttonFirstReadMaxMs.map(round),axes:axes.map(round),video:videoStats(r)});r.lastSample=now;r.bucket=newBucket();if(!final&&(now-r.start>=DIAG_MAX||r.samples.length>=600)){stopRecording('time-limit',false);return;}if(now-r.lastCheckpoint>=10000)checkpoint();recordRefresh();}
  function startRecording(){if(recording)return;const now=performance.now(),initial=recordConfig();rtcProbe.start(now);report=null;recording={start:now,lastSample:now,lastPoll:null,lastCheckpoint:now,lastVideo:null,axisPending:null,steerPending:null,steerDirection:0,channelPending:[null,null],press:Array(17).fill(null),bucket:newBucket(),samples:[],markers:[],configChanges:[],touchRouting:[],touchRoutingOmitted:0,sessionEvents:[{tMs:0,type:"recording-start"}],initial,configSignature:JSON.stringify(initial)};videoStats(recording);checkpoint();recordTimer=setInterval(()=>sampleRecording(),DIAG_INTERVAL);recordRefresh();}
  function stopRecording(reason='user',finalSample=true){if(!recording)return;const r=recording;clearInterval(recordTimer);recordTimer=null;if(finalSample)sampleRecording(true);report=buildReport(r,true,reason);rtcProbe.stop();recording=null;persistReport(report);recordRefresh();}
  function markProblem(type=markerType){if(!recording||recording.markers.length>=100)return;recording.markers.push({tMs:Math.round(performance.now()-recording.start),profile,type:problemTypes.includes(type)?type:markerType,mode:chatMode?'chat':menuMode?menuNavMode:contextMode});sampleRecording(true);checkpoint();recordRefresh();}
  function saveProgress(){if(!recording)return;sampleRecording(true);checkpoint();}
  window.addEventListener('pagehide',e=>{if(recording){if(e.persisted)saveProgress();else stopRecording('pagehide');}});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)saveProgress();});
  window.addEventListener('touchcancel',()=>{if(recording)recording.bucket.cancelEvents++;},{capture:true,passive:true});
  const native = typeof navigator.getGamepads === 'function' ? navigator.getGamepads.bind(navigator) : () => [];
  function normalizeLiveAxes(){for(let i=0;i<axes.length;i++)axes[i]=Number.isFinite(axes[i])?Math.max(-1,Math.min(1,axes[i])):0;return axes;}
  const pad = {id:'Xbox 360 Controller (XInput STANDARD GAMEPAD)', mapping:'standard', get index(){return slot;}, get connected(){return enabled;}, get timestamp(){return stamp;}, get axes(){return (lab||edit||document.hidden||nativeSurfaceMode()||(panel&&!panel.hidden))?[0,0,0,0]:settings.axisMode==='live'?normalizeLiveAxes():axes.map(v=>Number.isFinite(v)?Math.max(-1,Math.min(1,v)):0);}, get buttons(){return (lab||edit||document.hidden||nativeSurfaceMode()||(panel&&!panel.hidden))?Array.from({length:17},()=>({pressed:false,touched:false,value:0})):settings.axisMode==='live'?buttons:buttons.map(b=>({...b}));}, vibrationActuator:null, hapticActuators:[]};
  const read = () => {
    let out; try {out = Array.from(native() || []);} catch (_) {out=[];}
    if (!enabled || lab) return out;
    polls++;
    const now=performance.now();recordPoll(now);if(previousPollAt!==null){const gap=now-previousPollAt;if(gap<1000)pollInterval=pollInterval===null?gap:pollInterval*.9+gap*.1;}previousPollAt=now;
    while(out.length<4) out.push(null);
    if (out[slot]) {const free=out.findIndex(x=>!x); slot=free<0?out.length:free;}
    if(axes.some(v=>Math.abs(v)>.01)) nonzeroReads++;
    if(pendingAxisAt!==null){lastReadDelay=Math.max(0,performance.now()-pendingAxisAt);maxReadDelay=Math.max(maxReadDelay,lastReadDelay);pendingAxisAt=null;}
    out[slot]=settings.axisMode==='fresh'?{...pad,axes:pad.axes.slice(),buttons:pad.buttons.map(b=>({...b}))}:pad;
    return out;
  };
  try { Object.defineProperty(Navigator.prototype,'getGamepads',{configurable:true,writable:true,value:read}); installed=navigator.getGamepads===read; } catch (_) {}
  if (!installed) try {Object.defineProperty(navigator,'getGamepads',{configurable:true,value:read}); installed=navigator.getGamepads===read;} catch (_) {}
  const change = () => {stamp=performance.now();};
  function btn(i,v){ if(!Number.isInteger(i)||i<0||i>=buttons.length)return;v=Number.isFinite(v)?Math.max(0,Math.min(1,v)):0;if(recording&&isWoW()&&buttons[i].value!==v)routeLog('controller-button',null,null,{button:i,pressed:v>.5,value:v});recordButton(i,v);if(lab&&v>0)labButtons.add(i); buttons[i].value=v; buttons[i].pressed=v>.5; buttons[i].touched=v>0; change(); }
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
  function reset(reason='manual'){for(const up of [...keyOwners.values()])up(); for(const id of latchedModifiers.keys())unlatchModifier(id);for(const timer of pendingChordReleases)clearTimeout(timer);pendingChordReleases.clear();for(const i of pendingDigitalReleases.keys())cancelDigitalRelease(i);wowHoldBridge.cancel();clearWowGuard(); clearCpTap(); clearDialoguePulse(); clearCpAim(); clearCpScan(); if(recording){const b=recording.bucket,k=typeof reason==='string'?reason:(reason?.type||'other');b.resetEvents++;b.resetReasons[k]=(b.resetReasons[k]||0)+1;recording.lastPoll=null;recording.axisPending=null;recording.steerPending=null;recording.steerDirection=0;recording.channelPending.fill(null);} clearTimeout(sprintTimer);sprintTimer=null;clearScreenGesture(); stopAuto(); for(const release of active.values()) release(); active.clear(); modifierOwners.clear(); pendingAxisAt=null;if(recording){recording.steerPending=null;recording.steerDirection=0;recording.axisPending=null;recording.channelPending.fill(null);} axes.fill(0); for(let i=0;i<17;i++)btn(i,0); change(); }
  function stopAuto(){if(!autoRunning)return;autoRunning=false;if(axes[0]!==0||axes[1]!==0)recordAxis(0,0,0);axes[0]=axes[1]=0;change();if(autoNode){autoNode.classList.remove('held');setIcon(autoNode,'run','Auto-run');}}
  function toggleAuto(){if(!canControl()||edit||!visible)return;if(autoRunning){stopAuto();return;} // stop any held movement, not camera or jump
    for(const [k,release] of active){if(release.isMove)release();}
    autoRunning=true;if(axes[0]!==0||axes[1]!==-1)recordAxis(0,0,-1);axes[0]=0;axes[1]=-1;change();if(autoNode){autoNode.classList.add('held');setIcon(autoNode,'stop','Stop running');}}
  function announce(type){try {window.dispatchEvent(new GamepadEvent(type,{gamepad:pad}));} catch (_) {const e=new Event(type); Object.defineProperty(e,'gamepad',{value:pad}); window.dispatchEvent(e);} }
  function toggle(on){ if (lab || !installed || enabled===on) return; reset(on?'connect':'disconnect'); enabled=on; if(on){let real=[];try{real=Array.from(native()||[]);}catch(_){} slot=real.findIndex(x=>!x);if(slot<0)slot=real.length;polls=0;previousPollAt=null;pollInterval=null;} announce(on?'gamepadconnected':'gamepaddisconnected'); update(); }
  const fadingEnabled=()=>isWoW()?settings.fadeControls:isCyber()&&settings.cpFadeExtras;
  function wake(){if(!hud||!fadingEnabled())return;hud.classList.remove('idle');fadeDeadline=performance.now()+1800;if(fadeTimer)return;fadeTimer=setTimeout(function fade(){fadeTimer=null;const remaining=fadeDeadline-performance.now();if(remaining>0||active.size||autoRunning){fadeTimer=setTimeout(fade,Math.max(100,remaining>0?remaining:500));return;}hud.classList.add('idle');},1800);}
  function setLab(on){reset();if(on){if(enabled)toggle(false);axes=[0,0,0,0];buttons=Array.from({length:17},()=>({pressed:false,touched:false,value:0}));edit=false;hud.classList.remove('editing');lab=true;labPeaks.fill(0);labButtons.clear();visible=true;hud.hidden=false;panel.hidden=true;}else{lab=false;panel.hidden=false;}labReadout.hidden=!lab;labButton.textContent=lab?'Exit test':'Test controls';update();}
  function update(){ if(!status)return;
    if(labReadout&&!labReadout.hidden){axes.forEach((v,i)=>labPeaks[i]=Math.max(labPeaks[i],Math.abs(v)));labReadout.textContent=`LOCAL TEST — no input sent\nMove ${axes[0].toFixed(2)}, ${axes[1].toFixed(2)} | Look ${axes[2].toFixed(2)}, ${axes[3].toFixed(2)}\nPeak ${labPeaks.map(v=>v.toFixed(2)).join(' / ')} | Buttons seen: ${[...labButtons].join(', ')||'none'}\nHeld touches: ${active.size} | ${autoRunning?'Running':'Run off'}`;}
if(diagnostics)diagnostics.textContent=`Stick events: ${stickEvents} | Nonzero polls: ${nonzeroReads}\nLive: ${axes.map(v=>v.toFixed(2)).join(" / ")}\nPeak: ${peak.map(v=>v.toFixed(2)).join(" / ")}\nAxis mode: ${settings.axisMode}\nInput → API read: ${lastReadDelay===null?"—":lastReadDelay.toFixed(1)+" ms"} (max ${maxReadDelay.toFixed(1)} ms)\nTouch isolation: ${settings.isolateSticks?"ON":"OFF"}\nPage poll interval: ${pollInterval===null?"—":pollInterval.toFixed(1)+" ms"} (local only)\nCamera: ${settings.cameraMode} | Auto-run: ${autoRunning?"ON":"OFF"}`;status.textContent=(lab?'LOCAL TEST · ':edit?'EDIT MODE · ':'')+(!installed?'API hook failed':!enabled?'Controller OFF':polls?'ON · '+polls+' page reads':'ON · waiting for page reads'); }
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
    ['Heroic Strike'],
    ['Charge'],
    ['Rend'],
    ['Thunder Clap'],
    ['Battle Shout'],
    ['Hamstring'],
    ['Overpower'],
    ['Execute'],
    ['Shield Bash'],
    ['Sunder Armor'],
    ['Cleave'],
    ['Mortal Strike']
  ];
  function artIndex(i){const a=settings.ctArt?.[i];return Number.isInteger(a)&&warrior[a]?a:i;}
  function slotName(i){const v=settings.ctNames?.[i];return typeof v==='string'&&v.trim()?Array.from(v.trim()).slice(0,16).join(''):warrior[artIndex(i)][0];}
  function activeSlots(){
    const raw=Array.isArray(settings.ctOrder)?settings.ctOrder:[];
    return [...new Set([...raw,...slotIDs.map((_,i)=>i)])].filter(i=>Number.isInteger(i)&&i>=0&&i<12&&!settings.ctHidden?.[i]);
  }
  function drawAbility(e,i,label){
    const art=artIndex(i);
    e.style.setProperty('--spell-pos',((art%4)*100/3)+'% '+(Math.floor(art/4)*50)+'%');
    e.classList.add('ct-painted');
    e.innerHTML='';
    e.append(make('b','',label));
    if(settings.ctCaption)e.append(make('small','',slotName(i).slice(0,6)));
    e.setAttribute('aria-label',slotName(i)+' · '+label);
  }
  function padLabel(i){return ['LT','RT','L+R'][Math.floor(i/4)]+'↑→↓←'[i%4];}
  function slotLabel(i){return settings.ctPad?padLabel(i):slotKey(i);}
  function actionBox(i,w,h){
    const ids=activeSlots(),n=ids.length,j=ids.indexOf(i);
    const maxSize=51*wowNum('ctSize',1,.75,1.25);
    if(j<0)return {x:75,y:66,size:0};
    if(![3,4,6].includes(settings.ctCols)){
      const inner=n===12?3:n>=10?2:n>=7?1:0,outer=n-inner;
      const radius=n===1?0:Math.max(.5/Math.sin(Math.PI/outer),inner===3?1.6:inner===2?1.53:inner===1?1.02:0);
      const d=Math.min(maxSize,w*.29/(2*radius+1),h*.56/(2*radius+1));
      const r=j<outer?radius:inner===3?.58:inner===2?.5:0;
      const a=j<outer?2*Math.PI*j/outer:2*Math.PI*(j-outer)/inner+Math.PI/2;
      return {x:75+100*d*r*Math.sin(a)/w,y:65-100*d*r*Math.cos(a)/h,size:d-4};
    }
    const cols=Math.min(settings.ctCols,n),rows=Math.ceil(n/cols);
    const d=Math.min(maxSize,w*.29/cols,h*.54/rows);
    return {x:89-(cols-.5-j%cols)*d*100/w,y:94-(rows-.5-Math.floor(j/cols))*d*100/h,size:d-4};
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
    const label=i<0?(settings.ctPad?'Menu':'Esc'):slotLabel(i);
    e.classList.add('ct-action');e.textContent=label;
    if(i>=0)drawAbility(e,i,label);else e.setAttribute('aria-label',label);
  }
  function enableWarrior(target){
    if(target.ctBar)return;
        target.ctBackup=JSON.parse(JSON.stringify({positions:target.positions,controlScales:target.controlScales,leftHanded:!!target.leftHanded,wowInteract:!!target.wowInteract,autoRunButton:!!target.autoRunButton,foreverUndo:target.foreverUndo}));
        target.ctBar=true;target.leftHanded=false;target.wowInteract=true;target.autoRunButton=true;
        for(const [id,pos] of Object.entries({move:[11,78],jump:[94,84],interact:[94,65],autorun:[56,88],ctesc:[6,12]})){
          target.positions[id]=pos;target.controlScales[id]=id==='move'?1.1:1;
        }
  }
  const warriorPreset = null; // CLOUD_TOUCH_WARRIOR
  function applyWarrior(target,preset){
    if(!preset||!Number.isSafeInteger(preset.revision)||preset.revision<=(target.ctRevision||0)||![0,3,4,6].includes(preset.cols)||!Array.isArray(preset.hidden)||preset.hidden.some(i=>!Number.isInteger(i)||i<0||i>=12)||new Set(preset.hidden).size>=12)return false;
    enableWarrior(target);target.ctRevision=preset.revision;target.ctCols=preset.cols;
    target.ctHidden=Object.fromEntries(preset.hidden.map(i=>[i,true]));target.ctOrder=[];
    for(const id of slotIDs){delete target.positions[id];delete target.controlScales[id];}
    return true;
  }
  function createActionEditor(onUpdate){
    const host=make('details');host.append(make('summary','','Warrior action bars & Esc'));
    const hint=make('div','hint','Use Power to connect. While enabled, this layout takes priority over companion presets. Test Esc and 1 in WoW before hiding bars. Safari key events may be ignored. Controller mode uses LT, RT, then both triggers with ↑ → ↓ ←. Menu replaces Esc. Labels are manual. No cooldown data.');
    const button=action('Enable',()=>{
      reset('action-bar');
      if(settings.ctBar){
        const backup=settings.ctBackup;
        if(backup){for(const k of ['positions','controlScales','leftHanded','wowInteract','autoRunButton','foreverUndo']){if(backup[k]==null)delete settings[k];else settings[k]=backup[k];}}
        delete settings.ctBackup;settings.ctBar=false;
      }else{
        enableWarrior(settings);
      }
      refresh();
    });
    const refresh=()=>{save();config=activeConfig();layout();render();onUpdate();};
    function picker(name,items,changed){
      const line=make('label','',name),select=make('select');
      for(const [key,txt] of items){const o=make('option','',txt);o.value=String(key);select.append(o);}
      select.addEventListener('change',()=>changed(select.value));line.append(select);host.append(line);return select;
    }
    host.append(hint,button);
    const mode=picker('Input',[['key','Keyboard · test first'],['pad','Controller']],v=>{settings.ctPad=v==='pad';refresh();});
    const grid=picker('Arrangement',[[0,'Circular'],[4,'4 columns'],[3,'3 columns'],[6,'6 columns']],v=>{settings.ctCols=Number(v);align();});
    const size=picker('Size',[[.8,'Small'],[1,'Standard'],[1.2,'Large']],v=>{settings.ctSize=Number(v);align();});
    function align(){for(const id of slotIDs){delete settings.positions[id];delete settings.controlScales[id];}refresh();}
    host.append(action('Reset ability positions',align),make('div','hint','Changing size or columns resets individual slot positions. Use Move controls to drag any slot.'));
    const options=slotIDs.map((_,i)=>[i,(i+1)+' · '+warrior[i][0]]);
    let index=0;
    const slot=picker('Edit button',options,v=>{index=Number(v);render();});
    const key=picker('Keyboard key',Array.from(keysAllowed,k=>[k,k]),v=>{settings.ctKeys={...settings.ctKeys,[index]:v};refresh();});
    const line=make('label','','Custom name'),name=make('input');name.type='text';name.maxLength=16;name.placeholder='Ability name';name.autocomplete='off';
    for(const ev of ['keydown','keyup','keypress','beforeinput','paste'])name.addEventListener(ev,e=>e.stopPropagation());
    name.addEventListener('input',()=>{settings.ctNames={...settings.ctNames,[index]:name.value};save();layout();summary();});
    line.append(name);host.append(line);
    const art=picker('Warrior icon',warrior.map(([title],i)=>[i,title]),v=>{settings.ctArt={...settings.ctArt,[index]:Number(v)};refresh();});
    const captions=picker('Labels',[[0,'Keys only'],[1,'Keys + short names']],v=>{settings.ctCaption=v==='1';refresh();});
    const earlier=action('Move earlier',()=>shift(-1)),later=action('Move later',()=>shift(1));
    function shift(by){
      const ids=activeSlots(),at=ids.indexOf(index),to=at+by;
      if(at<0||to<0||to>=ids.length)return;
      [ids[at],ids[to]]=[ids[to],ids[at]];settings.ctOrder=ids;align();
    }
    const list=make('div','ct-list');
    const tiles=warrior.map((_,i)=>{
      const t=action('',()=>{settings.ctHidden={...settings.ctHidden,[i]:!settings.ctHidden?.[i]};align();});
      t.classList.add('ct-tile');list.append(t);return t;
    });
    const toolbar=make('div','line');toolbar.append(earlier,later);
    host.append(toolbar,make('div','hint','Tap icons below to hide or restore abilities. Dimmed icons are hidden. The remaining buttons close gaps without changing bindings. Order and visibility edits reset manual positions.'),list,action('Show all 12',()=>{settings.ctHidden={};align();}));
    const table=make('div','hint');table.style.whiteSpace='pre-line';host.append(table);
    function summary(){
      const ids=activeSlots();
      table.textContent=ids.map(i=>(i+1)+' · '+slotLabel(i)+'   '+slotName(i)).join('\n')||'All abilities hidden. Tap an icon to restore it.';
      if(!settings.ctPad&&new Set(ids.map(i=>slotKey(i))).size<ids.length)table.textContent+='\nDuplicate keys share the same WoW binding.';
      tiles.forEach((t,i)=>{drawAbility(t,i,slotLabel(i));t.setAttribute('aria-pressed',String(ids.includes(i)));});
    }
    function render(){
      host.hidden=profile!=='wow';if(host.hidden)return;
      button.textContent=settings.ctBar?'Disable and restore previous layout':'Enable Warrior bar & Esc';
      mode.value=settings.ctPad?'pad':'key';grid.value=String(settings.ctCols||0);size.value=String(settings.ctSize||1);
      key.disabled=!!settings.ctPad;slot.value=String(index);key.value=slotKey(index);name.value=settings.ctNames?.[index]||'';name.placeholder=warrior[artIndex(index)][0];
      art.value=String(artIndex(index));captions.value=settings.ctCaption?'1':'0';
      const ids=activeSlots(),at=ids.indexOf(index);
      earlier.disabled=at<=0;later.disabled=at<0||at===ids.length-1;
      summary();
    }
    return {host,render};
  }
  wow.push(['ctesc','act','Escape',6,12,42,'grid'],...slotIDs.map((id,i)=>[id,'act','Action '+(i+1),75,75,42,'grid']));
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
  function displayPosition(id,x,y){const p=settings.positions[id]||[x,y];return isWoW()&&settings.leftHanded?[100-p[0],p[1]]:p;}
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
  const essentialIds={wow:['move','look','jump','interact','autorun','ctesc',...slotIDs],wowretail:['move','look','jump','interact','autorun'],cyberpunk:['move','look','cp_aim','cp_jump','cp_use','cp_dash','cp_crouch','cp_sprint','cp_scan','cp_gadget','cp_weapon','cp_heal','cp_menu','cp_view'],cyberdrive:['move','look','cd_combined','cd_handbrake','cd_exit','cd_camera','cd_menu','cd_view']};
  function activeConfig(){if(menuMode)return [];if(profile==='cyberpunk'&&contextMode==='loot')return [];if(profile==='cyberpunk'&&contextMode==='radial')return cyberpunk.filter(c=>c[0]==='cp_weapon');const rows=(configs[profile]||[]).filter(c=>essentialIds[profile]?.includes(c[0])&&(c[1]!=='act'||settings.ctBar)&&(!slotIDs.includes(c[0])||activeSlots().includes(slotIDs.indexOf(c[0])))).map(c=>c[7]?c.map((v,i)=>i===7?false:v):c);if(profile==='cyberpunk'&&(settings.cpFireAlways||settings.cpDoubleTapFire===false))rows.push(cpFireControl.map((v,i)=>i===7?false:v));return rows;}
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
  function layout(){const r=hud.getBoundingClientRect();const geometry=[];const ids=new Set(config.map(a=>a[0]));for(const [id,e] of nodes)e.hidden=!ids.has(id);for(const [id,,,x,y,w,,extra] of config){const e=nodes.get(id);if(!e)continue;const idx=slotIDs.indexOf(id),cell=idx>=0&&r.width&&r.height?actionBox(idx,r.width,r.height):null;const pos=cell?displayPosition(id,cell.x,cell.y):displayPosition(id,x,y);paintAction(e,id);const isStick=nodes.get(id).classList.contains('stick');if(id==='move'){const wheel=profile==='cyberdrive'&&!menuMode;e.classList.toggle('drive-wheel',wheel);const knob=e.querySelector('.knob');if(knob)setIcon(knob,wheel?'steeringwheel':'compass',wheel?'Steering wheel':'Movement');e.setAttribute('aria-label',wheel?'Steering wheel':'Movement');}const individual=isWoW()&&!menuMode?(id==='move'?wowNum('wowMoveSize',1,.65,1.5):id==='jump'?wowNum('wowJumpSize',1,.65,1.5):1):1;const driveSize=profile==='cyberdrive'&&!menuMode?driveControlSize(id,w*settings.size,r.width,r.height):null;const nominal=cell?.size??driveSize??Math.min(w*settings.size*individual,r.height*(menuMode?(isStick?.27:.16):(id==='move'||id==='look'?(profile==='witcher'&&id==='move'?.29:.25):.145)));const sz=fitCyberPair(id,Math.min(r.width||Infinity,r.height||Infinity,nominal*controlScale(id)),pos,r);const combined=id==='cd_combined',box=combined?combinedPedalBox(pos,r):null;const cw=box?.width??sz,ch=box?.height??sz;e.hidden=!!extra&&!extras&&!edit;const xp=box?box.x:r.width?hudCenter(r.width,pos[0],cw):0;const yp=box?box.y:r.height?hudCenter(r.height,pos[1],ch):0;e.style.left=r.width?xp+'px':pos[0]+'%';e.style.top=r.height?yp+'px':pos[1]+'%';e.style.width=cw+'px';e.style.height=ch+'px';const wheel=id==='move'&&profile==='cyberdrive'&&!menuMode;const quiet=isCyber()&&!menuMode&&(!!extra||['cd_horn','cd_radio','cd_camera','cd_view','cd_menu','cp_view','cp_menu'].includes(id));e.classList.toggle('secondary',quiet);e.style.opacity=wheel&&settings.cpWheelOpacity>0?wowNum('cpWheelOpacity',.4,.15,1):quiet&&settings.cpHudQuiet?Math.min(settings.opacity,.22):settings.opacity;e.style.setProperty('--normal-opacity',e.style.opacity);if(wheel)e.style.setProperty('--wheel-visual',wowNum('cpWheelVisualScale',1,.65,1));if(id==='look'){e.hidden=!['swipe','joystick'].includes(settings.cameraMode);e.classList.toggle('swipe',settings.cameraMode==='swipe');}if(id==='autorun')e.hidden=!settings.autoRunButton;if(id==='interact')e.hidden=!settings.wowInteract&&!edit;if(isWoW()&&!menuMode)e.classList.toggle('round-wow',settings.wowLayoutPreset!=='original'&&['jump','interact','autorun'].includes(id));else e.classList.remove('round-wow');geometry.push({id,x:xp,y:yp,w:cw,h:ch,hidden:e.hidden});}if(layoutWarning){const pairs=controlOverlaps(geometry);layoutWarning.textContent=pairs.length?'Possible control overlap: '+pairs.slice(0,4).map(p=>p.join(' / ')).join(', '):'No bounding-box overlaps in this layout.';}}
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
  for(const type of captureTypes)window.addEventListener(type,ev=>{if(!isWoW()&&profile!=='witcher'&&!isCyber()&&!ownedButtonTouches.size)return;const ts=Array.from(ev.changedTouches||[]);if(type==='touchstart'){for(const t of ts)ownedButtonTouches.delete(t.identifier);if(buttonRoute(ev)&&(canControl()||edit))for(const t of ts)ownedButtonTouches.add(t.identifier);}const own=ts.filter(t=>ownedButtonTouches.has(t.identifier));if(!own.length)return;if(type==='touchend'||type==='touchcancel')for(const t of own){ownedButtonTouches.delete(t.identifier);rememberEnd(t.clientX,t.clientY);}if(recording&&own.length!==ts.length)recording.bucket.mixedTouchEvents++;if((isWoW()||profile==='witcher')&&own.length!==ts.length)return;blockEvent(ev,'isolatedControlEvents');},{capture:true,passive:false});
  for(const type of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture']) window.addEventListener(type,ev=>{
    if(ev.pointerType!=='touch')return;
    const strict=strictCamera();
    if(type==='pointerdown')ownedStickPointers.delete(ev.pointerId);
    if(type==='pointerdown'&&strict&&settings.isolateSticks&&(canControl()||edit)&&stickRoute(ev))ownedStickPointers.add(ev.pointerId);
    if(ownedStickPointers.has(ev.pointerId)){if(type==='pointerup'||type==='pointercancel'||type==='lostpointercapture'){ownedStickPointers.delete(ev.pointerId);rememberEnd(ev.clientX,ev.clientY);}if(recording)recording.bucket.isolatedControlEvents++;if(ev.cancelable)ev.preventDefault();ev.stopImmediatePropagation();return;}
    if(settings.isolateSticks&&(canControl()||edit)&&stickRoute(ev))ev.stopImmediatePropagation();
  },{capture:true,passive:false});
  // Observe native touches without delaying taps. Claim only drags over the visible stream.
  // Native start/end are intentionally delivered to the site to avoid stuck native touches.
  let screenTouches=new Map(), screenPointers=new Map(), screenGesture=null, buttonLook=null, screenTimer=null, screenDeadline=0, suppressClick=null;
  function clearScreenGesture(){cpFloatingId=null;if(screenGesture||buttonLook)stopScreen('reset');buttonLook=null;clearTimeout(screenTimer);screenTimer=null;screenTouches.clear();screenPointers.clear();screenGesture=null; suppressClick=null;axes[2]=axes[3]=0;change();}
  function screenActive(){return !nativeSurfaceMode()&&contextMode!=='radial'&&enabled&&visible&&!chatMode&&!wheelMode&&!edit&&!lab&&!menuMode&&settings.cameraMode==='screen'&&panel&&panel.hidden&&!document.hidden;}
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
  function wowHoldEligible(){return settings.wowHoldEnabled!==false&&isWoW()&&enabled&&!chatMode&&!wheelMode&&!edit&&!lab&&!!panel?.hidden&&!document.hidden&&active.size===0&&latchedModifiers.size===0;}
  const wowHoldBridge=createWowHoldBridge(()=>performance.now(),wowHoldEligible,routeLog,setTimeout,clearTimeout,()=>settings.wowHoldMs,()=>settings.wowHoldTravel);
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
  function cameraAxis(x,y){x=Number.isFinite(x)?clamp(x,-1,1):0;y=Number.isFinite(y)?clamp(y,-1,1):0;[x,y]=wowCamera(x,y);if(axes[2]===x&&axes[3]===y)return;recordAxis(2,x,y);axes[2]=x;axes[3]=y;peak[2]=Math.max(peak[2],Math.abs(x));peak[3]=Math.max(peak[3],Math.abs(y));if(pendingAxisAt===null)pendingAxisAt=performance.now();change();}
  function stopScreen(reason='end'){clearTimeout(screenTimer);screenTimer=null;if(recording&&(buttonLook||screenGesture)?.lastMotionAt!=null&&(axes[2]||axes[3])){const b=recording.bucket;b.cameraStops[reason]=(b.cameraStops[reason]||0)+1;histAdd(b.cameraStopHistogram,performance.now()-(buttonLook||screenGesture).lastMotionAt);}cameraAxis(0,0);}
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
      if(first){g.claimed=true;if(recording){recording.bucket.screenClaims++;recording.bucket.screenSwipeFirstClaimMs+=elapsed;histAdd(recording.bucket.claimHistogram,elapsed);}}
      const [ax,ay]=(profile==='witcher'?witcherCamera:isCyber()?cyberVector:precisionVector)(first?x-g.startX:dx,first?y-g.startY:dy,first?elapsed:now-g.at);
      cameraAxis(ax,ay);g.x=x;g.y=y;g.at=now;g.lastMotionAt=now;if(recording)g.distance=(g.distance||0)+mag;stickEvents++;wake();armScreenStop(profile==='witcher'?wtStopDelay():isCyber()?cyberStopDelay():wowNum('swipeStop',35,25,100));return true;
    }
if(!g.claimed){if(Math.hypot(x-g.startX,y-g.startY)<swipeThreshold()||(isWoW()&&wowHoldBridge.protectCamera(x,y)))return false;g.claimed=true;if(recording){recording.bucket.screenClaims++;recording.bucket.screenSwipeFirstClaimMs+=now-g.startedAt;histAdd(recording.bucket.claimHistogram,now-g.startedAt);}g.x=x;g.y=y;g.at=now; // use initial direction, not a jump from the joystick center
      const d=Math.hypot(x-g.startX,y-g.startY);const v=Math.min(.85,d/24*settings.swipeGain);cameraAxis((x-g.startX)/d*v*(settings.invertX?-1:1),(y-g.startY)/d*v*(settings.invertY?-1:1));
    }else if(mag>=(isWoW()?Math.max(.7,Number(settings.swipeJitter)||.7):.7)){const dt=Math.max(8,Math.min(80,now-g.at)),speed=mag/dt;const strength=Math.min(1,speed*settings.swipeGain*(!isWoW()||settings.adaptiveCamera?(.75+.65*Math.min(1,speed/1.2)):1));cameraAxis(dx/mag*strength*(settings.invertX?-1:1),dy/mag*strength*(settings.invertY?-1:1));g.x=x;g.y=y;g.at=now;}else return true;
    if(recording)g.distance=(g.distance||0)+mag;stickEvents++;wake();g.lastMotionAt=now;armScreenStop(isWoW()?wowNum('swipeStop',35,25,100):isCyber()?cyberStopDelay():50);return true;}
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
  function setWowUiMode(on){if(!isWoW())return false;reset('wow-native-ui');wowUiMode=!!on;compatGuard=null;clearWowGuard();nativeWowTouches.clear();nativeWowPointers.clear();routeLog(wowUiMode?'native-ui-enter':'native-ui-exit',null,null);return true;}
  // Native UI owns its entire touch lifecycle, even while a camera finger is held.
  const nativeWowTouches=new Map(),nativeWowPointers=new Map();let recentNativeWow=[];
  function noteNativeWow(x,y){const now=performance.now();recentNativeWow=recentNativeWow.filter(t=>now-t.at<600).slice(-12);recentNativeWow.push({x,y,at:now});}
  function nativeWowClick(ev){if(!isWoW())return false;const now=performance.now();return [...nativeWowTouches.values(),...nativeWowPointers.values(),...recentNativeWow.filter(t=>now-t.at<600)].some(t=>Math.hypot(ev.clientX-t.x,ev.clientY-t.y)<26);}
  window.addEventListener('blur',()=>{nativeWowTouches.clear();nativeWowPointers.clear();recentNativeWow=[];});
  function nativeWowTouch(t){nativeWowTouches.set(t.identifier,{x:t.clientX,y:t.clientY});noteNativeWow(t.clientX,t.clientY);}
  function blockCameraTouch(ev,owned,ts){if(!owned.length)return;if(recording&&owned.length!==ts.length)recording.bucket.mixedTouchEvents++; // A trusted mixed event cannot be selectively cancelled. Prefer native UI in WoW.
    if(isWoW()&&owned.length!==ts.length)return;
    blockEvent(ev,'isolatedCameraEvents');}

  const strictCamera=()=>profile==='witcher'?!!settings.wtStrict:isCyber()&&settings.cpStrict;
  function blockEvent(ev,key){if(recording)recording.bucket[key]++;if(ev.cancelable)ev.preventDefault();ev.stopImmediatePropagation();}
  function rememberEnd(x,y){compatGuard={x,y,until:performance.now()+450};}
  function touchOwned(ev){const ts=Array.from(ev.changedTouches||[]);return ts.filter(t=>ownedTouch.has(t.identifier));}
  window.addEventListener('touchstart',ev=>{
    if(isWoW()&&!ev.composedPath().includes(root)){clearWowGuard();for(const t of ev.changedTouches||[])routeLog(wowNativeUi()?'native-ui-touch-start':'touch-start',t.clientX,t.clientY);}
    for(const t of ev.changedTouches||[])ownedTouch.delete(t.identifier);if(nativeSurfaceMode()||!screenActive())return;
    const ts=Array.from(ev.changedTouches||[]);let owned=0;
    for(const t of ts){const nativeSecond=isWoW()&&!!screenGesture;
      if(nativeSecond||!gamePoint(ev,t.clientX,t.clientY)){if(isWoW()&&!ev.composedPath().includes(root)){nativeWowTouch(t);routeLog('native-secondary',t.clientX,t.clientY);if(recording)recording.bucket.nativeUiStarts++;}continue;}
      if(strictCamera()){ownedTouch.add(t.identifier);owned++;if(recording)recording.bucket.isolatedCameraTouches++;}
      if(isCyber()&&settings.moveOrigin==='floating'&&cpLeft(t.clientX)){
        const move=stickRoutes.get(nodes.get('move'));if(cpFloatingId===null&&move?.startFloating('touch:'+t.identifier,t.clientX,t.clientY))cpFloatingId=t.identifier;continue;
      }
      if(buttonLook||((cpGameplay()||profile==='witcher')&&screenGesture))continue;screenTouches.set(t.identifier,true);if(recording)recording.bucket.screenStarts++;
      if(screenTouches.size===1&&!screenGesture){const now=performance.now();screenGesture={id:t.identifier,startX:t.clientX,startY:t.clientY,x:t.clientX,y:t.clientY,at:now,startedAt:now,distance:0,claimed:false};
        if(cpGameplay()){const first=cpTapCandidate;cpTapCandidate=null;const shoot=settings.cpDoubleTapFire!==false&&!nodes.get('cp_fire')?.dataset.hold&&first&&now-first.at<=wowNum('cpDoubleTap',320,180,400)&&Math.hypot(t.clientX-first.x,t.clientY-first.y)<=wowNum('cpTapDistance',100,40,120)&&!cpScanLatched&&!buttons[4].pressed;
          if(shoot){screenGesture.shoot=true;if(recording)recording.bucket.cpFireRecognized++;beginCpFire();}}
      }
      else{if(recording)recording.bucket.screenMultiTouch++;stopScreen('multitouch');screenGesture=null;}
    }
    if(owned){blockCameraTouch(ev,touchOwned(ev),ts);}else if(ts.length){compatGuard=null;suppressClick=null;}
  },{capture:true,passive:false});
  window.addEventListener('touchmove',ev=>{
    const owned=touchOwned(ev),ts=Array.from(ev.changedTouches||[]);
    if(nativeSurfaceMode()&&!owned.length)return;
    if(isWoW())for(const t of ts)if(nativeWowTouches.has(t.identifier))nativeWowTouches.set(t.identifier,{x:t.clientX,y:t.clientY});
    if(cpFloatingId!==null){const t=latestChangedTouch(ev,cpFloatingId);if(t)stickRoutes.get(nodes.get('move'))?.moveFloating(t.clientX,t.clientY,ev.timeStamp);}
    let claimed=false;
    if(screenActive()&&screenGesture&&screenTouches.size===1){const g=screenGesture,t=ts.find(t=>t.identifier===g.id);if(t){const start=performance.now();if(cpGameplay()&&!g.shoot)cpTapTravel(g,t.clientX,t.clientY);claimed=screenMove(g,t.clientX,t.clientY);if(recording)recording.bucket.swipeHandlerMaxMs=Math.max(recording.bucket.swipeHandlerMaxMs,performance.now()-start);}}
    if(isWoW()&&claimed&&screenGesture&&!screenGesture.routeClaimLogged){screenGesture.routeClaimLogged=true;wowHoldBridge.drag();routeLog('camera-claim',screenGesture.x,screenGesture.y,{elapsedMs:Math.round(performance.now()-screenGesture.startedAt)});}
    if(owned.length){blockCameraTouch(ev,owned,ts);}
    else if(claimed&&ts.length===1){if(ev.cancelable)ev.preventDefault();if(settings.isolateSticks)ev.stopImmediatePropagation();}
  },{capture:true,passive:false});
  for(const type of ['touchend','touchcancel'])window.addEventListener(type,ev=>{
    const ts=Array.from(ev.changedTouches||[]),owned=touchOwned(ev);if(nativeSurfaceMode()&&!owned.length){if(!ev.composedPath().includes(root))for(const t of ts)routeLog(type==='touchend'?'native-ui-touch-end':'native-ui-touch-cancel',t.clientX,t.clientY);return;}
    for(const t of ts){if(t.identifier===cpFloatingId){cpFloatingId=null;stickRoutes.get(nodes.get('move'))?.endFloating(type==='touchend');}if(nativeWowTouches.delete(t.identifier)){noteNativeWow(t.clientX,t.clientY);routeLog('native-end',t.clientX,t.clientY);}if(ownedTouch.delete(t.identifier))rememberEnd(t.clientX,t.clientY);screenTouches.delete(t.identifier);if(screenGesture?.id!==t.identifier)continue;
      const g=screenGesture;if(isWoW()){routeLog(g.claimed?'camera-end':'tap-end',t.clientX,t.clientY,{cancelled:type==='touchcancel',durationMs:Math.round(performance.now()-g.startedAt)});if(!g.claimed&&type==='touchend'&&performance.now()-g.startedAt>=500)routeLog('native-hold-pass',t.clientX,t.clientY,{durationMs:Math.round(performance.now()-g.startedAt)});}if(cpGameplay()){
        const normal=type==='touchend',now=performance.now();
        if(g.shoot)releaseCpFire(normal);
        else if(settings.cpDoubleTapFire!==false&&normal&&screenActive()&&!cpScanLatched&&!buttons[4].pressed&&cpFirstTap(g,t.clientX,t.clientY,now))cpTapCandidate={x:g.startX,y:g.startY,at:now};
        else cpTapCandidate=null;
      }if(recording&&type==='touchend'){const b=recording.bucket,elapsed=performance.now()-g.startedAt;if(g.claimed){b.screenSwipeEnds++;b.screenSwipeTimeMs+=elapsed;b.screenSwipeDistancePx+=g.distance||0;}else{b.screenUnclaimedEnds++;if(elapsed<300&&Math.hypot(t.clientX-g.startX,t.clientY-g.startY)<swipeThreshold())b.screenTaps++;}}
      if(g.claimed&&type==='touchend')suppressClick={x:t.clientX,y:t.clientY,until:performance.now()+350};if(recording&&type==='touchcancel')recording.bucket.cancelByControl.camera++;stopScreen(type==='touchcancel'?'cancel':'end');screenGesture=null;
    }
    if(owned.length){blockCameraTouch(ev,owned,ts);}

  },{capture:true,passive:false});
  window.addEventListener('pointerdown',ev=>{if(ev.pointerType!=='touch')return;ownedPointer.delete(ev.pointerId);screenPointers.delete(ev.pointerId);nativeWowPointers.delete(ev.pointerId);compatGuard=null;suppressClick=null;if(nativeSurfaceMode())return;if(isWoW()&&!ev.composedPath().includes(root))clearWowGuard();compatGuard=null;suppressClick=null;if(isWoW()&&(screenGesture||ownedPointer.size||!gamePoint(ev,ev.clientX,ev.clientY))&&!ev.composedPath().includes(root)){nativeWowPointers.set(ev.pointerId,{x:ev.clientX,y:ev.clientY});noteNativeWow(ev.clientX,ev.clientY);return;}if(gamePoint(ev,ev.clientX,ev.clientY)){suppressClick=null;screenPointers.set(ev.pointerId,[ev.clientX,ev.clientY,performance.now()]);if(strictCamera()){ownedPointer.set(ev.pointerId,true);blockEvent(ev,'isolatedCameraEvents');}}},{capture:true,passive:false});
  window.addEventListener('pointermove',ev=>{if(nativeSurfaceMode()&&!ownedPointer.has(ev.pointerId))return;if(nativeWowPointers.has(ev.pointerId)){nativeWowPointers.set(ev.pointerId,{x:ev.clientX,y:ev.clientY});return;}if(ownedPointer.has(ev.pointerId)){blockEvent(ev,'isolatedCameraEvents');return;}const p=screenPointers.get(ev.pointerId);if(p&&screenActive()&&settings.isolateSticks&&screenPointers.size===1&&screenTouches.size<=1&&!(isWoW()&&wowHoldBridge.protectCamera(ev.clientX,ev.clientY))&&Math.hypot(ev.clientX-p[0],ev.clientY-p[1])>=claimThreshold(Math.hypot(ev.clientX-p[0],ev.clientY-p[1]),performance.now()-p[2])){if(ev.cancelable)ev.preventDefault();ev.stopImmediatePropagation();}},{capture:true,passive:false});
  for(const type of ['pointerup','pointercancel'])window.addEventListener(type,ev=>{if(nativeWowPointers.delete(ev.pointerId))noteNativeWow(ev.clientX,ev.clientY);screenPointers.delete(ev.pointerId);if(ownedPointer.delete(ev.pointerId)){rememberEnd(ev.clientX,ev.clientY);blockEvent(ev,'isolatedCameraEvents');}},{capture:true,passive:false});
  for(const type of ['mousedown','mouseup','click','dblclick','contextmenu'])window.addEventListener(type,ev=>{if(ev.composedPath().includes(root))return;if(nativeSurfaceMode()){routeLog('native-ui-mouse-pass',ev.clientX,ev.clientY,{event:type,button:ev.button,trusted:!!ev.isTrusted});return;}if(isWoW()&&(type!=='click'||ev.button===2)){if(recording&&screenActive())routeLog('native-mouse-pass',ev.clientX,ev.clientY,{event:type,button:ev.button,trusted:!!ev.isTrusted});return;}if(nativeWowClick(ev)){routeLog('native-mouse-pass',ev.clientX,ev.clientY,{event:type,button:ev.button});return;}if(!isWoW()&&compatGuard&&performance.now()<compatGuard.until&&Math.hypot(ev.clientX-compatGuard.x,ev.clientY-compatGuard.y)<32){blockEvent(ev,'blockedCompatibilityEvents');return;}if(type==='click'&&screenActive()&&suppressClick&&performance.now()<suppressClick.until&&Math.hypot(ev.clientX-suppressClick.x,ev.clientY-suppressClick.y)<24){suppressClick=null;ev.preventDefault();ev.stopImmediatePropagation();return;}if(isWoW()&&recording&&(screenActive())){const r=hitStream();if(r&&ev.clientX>=r.left&&ev.clientX<=r.right&&ev.clientY>=r.top&&ev.clientY<=r.bottom)routeLog('mouse-pass',ev.clientX,ev.clientY,{event:type,button:ev.button,trusted:ev.isTrusted});}},{capture:true,passive:false});
  function bindStick(e,id,knob){
    let current=null, originX=0, originY=0, radius=1, visualRadius=1, lastX=0,lastY=0,lastAt=0, swipeTimer=null, floatStyle=null;
    const menuStick=id.startsWith('menu_');const index=id==='move'||id==='menu_move'?0:2, camera=index===2;
    let dialogueArmed=true,sprintOutside=false,sprintBoundary=1;
    let steerLeft=1,steerRight=1,steerPrevious=0,previousSteerTiming=null;
    const drivingStick=()=>id==='move'&&profile==='cyberdrive'&&!menuMode;
    const dialogueStick=()=>id==='menu_move'&&isCyber()&&menuMode&&menuNavMode==='dialogue';
    function setAxis(x,y){
      if(camera&&!menuStick)[x,y]=wowCamera(x,y);
      if(axes[index]===x&&axes[index+1]===y)return;
      recordAxis(index,x,y);axes[index]=x;axes[index+1]=y;if(lab){labPeaks[index]=Math.max(labPeaks[index],Math.abs(x));labPeaks[index+1]=Math.max(labPeaks[index+1],Math.abs(y));}
      if(pendingAxisAt===null)pendingAxisAt=performance.now();
      peak[index]=Math.max(peak[index],Math.abs(x));peak[index+1]=Math.max(peak[index+1],Math.abs(y));change();
    }
    function move(x,y,eventAt,source,coalesced=0,used=false){
      if(!Number.isFinite(x)||!Number.isFinite(y))return;
      const steerAt=recording&&drivingStick()?performance.now():null;
      if(edit){const r=hud.getBoundingClientRect();if(r.width&&r.height){settings.positions[id]=[Math.max(3,Math.min(97,(isWoW()&&settings.leftHanded?1-(x-r.left)/r.width:(x-r.left)/r.width)*100)),Math.max(6,Math.min(94,(y-r.top)/r.height*100))];layout();}return;}
      if(camera&&!menuStick&&settings.cameraMode==='swipe'){
        const now=performance.now(),dx=x-lastX,dy=y-lastY,dt=Math.max(8,Math.min(80,now-lastAt));
        const mag=Math.hypot(dx,dy);if(mag<settings.swipeJitter)return; // accumulate small movements, ignore stationary noise
        lastX=x;lastY=y;lastAt=now;
        const speed=mag/dt, gain=settings.adaptiveCamera?(.65+.85*Math.min(1,speed/1.2)):1;
        const strength=curve(Math.min(1,speed*settings.swipeGain*gain),settings.curve);
        const [ax,ay]=profile==='witcher'&&settings.wtPrecision?witcherCamera(dx,dy,dt):isCyber()&&settings.cpPrecision?cyberVector(dx,dy,dt):isWoW()&&settings.wowPrecision?precisionVector(dx,dy,dt):[dx/mag*strength*(settings.invertX?-1:1),dy/mag*strength*(settings.invertY?-1:1)];
        setAxis(ax,ay);stickEvents++;if(!settings.lightweight)knob.style.transform=`translate3d(${ax*visualRadius}px,${ay*visualRadius}px,0)`;
        clearTimeout(swipeTimer);swipeTimer=setTimeout(()=>{setAxis(0,0);knob.style.transform='';swipeTimer=null;},profile==='witcher'?wtStopDelay():isCyber()?cyberStopDelay():settings.swipeStop);return;
      }
      const dx=(x-originX)/radius,dy=(y-originY)/radius;
      if(dialogueStick()){
        const mag=Math.hypot(dx,dy);if(mag<=.24)dialogueArmed=true;
        if(dialogueArmed&&Math.abs(dy)>=.55&&Math.abs(dy)>Math.abs(dx)*1.15){dialogueArmed=false;pulseDialogue(dy<0?12:13);}
        setAxis(0,0);if(!settings.lightweight)knob.style.transform=`translate3d(0,${clamp(dy,-1,1)*visualRadius}px,0)`;return;
      }
      if(id==='move'&&profile==='cyberpunk'&&!menuMode&&contextMode==='gameplay'&&settings.cpSprintBoundary!==false){
        const distance=Math.hypot(x-originX,y-originY),forward=dy<0&&-dy>=Math.abs(dx)*.45;
        if(distance<sprintBoundary*.88){sprintOutside=false;e.classList?.remove('sprint-edge');}
        if(!sprintOutside&&distance>=sprintBoundary&&forward&&!sprintTimer){sprintOutside=true;e.classList?.add('sprint-edge');if(!nodes.get('cp_sprint')?.dataset.hold){if(recording)recording.bucket.sprintBoundaryActivations++;btn(10,1);sprintTimer=setTimeout(()=>{sprintTimer=null;if(!nodes.get('cp_sprint')?.dataset.hold)btn(10,0);},150);}}
      }
      if(drivingStick()){
        // Rebase only at saturation so reversal responds on the next movement, without excess drag travel.
        const distance=x-originX,span=distance<0?steerLeft:steerRight,raw=clamp(distance/span,-1,1);
        if(Math.abs(distance)>span)originX=x-raw*span;
        const dead=wowNum('cpSteerDead',.035,.01,.10),exponent=wowNum('cpSteering',2.40,1,2.5),comp=wowNum('cpSteerComp',0,0,.25);
        const result=driveSteering(raw,steerPrevious,dead,exponent,comp,settings.cpWheelFilter,wowNum('cpWheelResponse',.10,0,.18),wowNum('cpWheelOuterBoost',0,0,.65));
        steerPrevious=result.raw;setAxis(result.output,0);stickEvents++;
        if(recording){const b=recording.bucket;b.steerSamples++;if(steerAt!==null){const d=Math.max(0,performance.now()-steerAt);b.steerEvents++;b.steerHandlerSum+=d;b.steerHandlerMax=Math.max(b.steerHandlerMax,d);if(source)previousSteerTiming=noteSteerTiming(b,eventAt,steerAt,previousSteerTiming,source,coalesced,used);}if(result.filtered)b.steerJitterFiltered++;if(result.output===0)b.steerNeutral++;if(Math.abs(result.output)>=.999)b.steerFullLock++;}
        knob.style.transition='none';knob.style.transform=`rotate(${steerPrevious*120}deg)`;return;
      }
      const mag=Math.hypot(dx,dy), unitX=mag?dx/mag:0,unitY=mag?dy/mag:0;
      const dead=Math.max(.01,Math.min(.3,Number(settings.deadzone)||.06));
      const normalized=Math.max(0,(Math.min(1,mag)-dead)/(1-dead));
      const gain=camera&&!menuStick?settings.sensitivity:1;
      const strength=Math.min(1,curve(normalized,menuStick?'linear':camera?settings.curve:settings.moveCurve)*gain);
      let ax=unitX*strength*(camera&&!menuStick&&settings.invertX?-1:1);
      const ay=unitY*strength*(camera&&!menuStick&&settings.invertY?-1:1);
      if(isWoW()&&id==='move'&&autoRunning&&settings.wowSteerRun){if(dy>.3){stopAuto();setAxis(ax,ay);}else{setAxis(ax,-Math.sqrt(Math.max(0,1-ax*ax)));}}else setAxis(ax,ay);stickEvents++;
      const visual=Math.min(1,mag)*visualRadius;
      if(!settings.lightweight)knob.style.transform=`translate3d(${unitX*visual}px,${unitY*visual}px,0)`;
    }
    function start(k,x,y){
      if(chatMode||wheelMode||current!==null||(!canControl()&&!edit))return false;wake();
      const r=e.getBoundingClientRect();if(!r.width||!r.height)return false;
      const floating=!menuStick&&!edit&&(camera?settings.cameraOrigin==='floating'||settings.cameraMode==='swipe':settings.moveOrigin==='floating');
      if(!camera&&!edit&&!(isWoW()&&id==='move'&&settings.wowSteerRun&&autoRunning))stopAuto();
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
    function end(normal=false){if(current===null)return;if(dialogueStick()&&!normal)clearDialoguePulse();if(id==='move'&&profile==='cyberpunk'&&!menuMode&&!edit){sprintOutside=false;e.classList?.remove('sprint-edge');if(sprintTimer!==null){clearTimeout(sprintTimer);sprintTimer=null;if(!nodes.get('cp_sprint')?.dataset.hold)btn(10,0);}}active.delete(current);current=null;clearTimeout(swipeTimer);swipeTimer=null;if(isWoW()&&id==='move'&&autoRunning&&settings.wowSteerRun&&!edit&&normal)setAxis(0,-1);else{if(id==='move'&&autoRunning)stopAuto();setAxis(0,0);}if(drivingStick()){knob.style.transition=normal?'transform '+wowNum('cpWheelReturnMs',120,0,300)+'ms ease-out':'none';knob.style.transform='rotate(0deg)';}else{knob.style.transition='';knob.style.transform='';}if(floatStyle){e.style.left=floatStyle[0];e.style.top=floatStyle[1];floatStyle=null;}if(edit)save();}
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
      else if(matching(ev)){if(recording&&ev.type==='touchcancel')recording.bucket.cancelByControl[camera?'look':'move']++;end(ev.type==='touchend');}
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
  function moveButtonLook(g,ev){if(!g||!canControl()||!Number.isFinite(ev.clientX)||!Number.isFinite(ev.clientY))return;if(buttonLook!==g){if(buttonLook||screenGesture||Math.hypot(ev.clientX-g.startX,ev.clientY-g.startY)<claimThreshold(Math.hypot(ev.clientX-g.startX,ev.clientY-g.startY),performance.now()-g.startedAt))return;buttonLook=g;if(recording)recording.bucket.screenStarts++;}if(buttonLook!==g)return;const now=performance.now();screenMove(g,ev.clientX,ev.clientY);if(recording)recording.bucket.swipeHandlerMaxMs=Math.max(recording.bucket.swipeHandlerMaxMs,performance.now()-now);}
  function endButtonLook(g){if(!g||buttonLook!==g)return;if(recording&&g.claimed){const b=recording.bucket;b.screenSwipeEnds++;b.screenSwipeTimeMs+=performance.now()-g.startedAt;b.screenSwipeDistancePx+=g.distance||0;}stopScreen('end');buttonLook=null;}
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
      if(chatMode||wheelMode||(!edit&&!canControl()))return;wake();ev.preventDefault();ev.stopPropagation();const p=ev.pointerId;if(active.has(p)||e.dataset.hold)return;
      e.dataset.hold=String(p);try{e.setPointerCapture(p);}catch(_){}let move,release;
      if(edit){move=v=>{const r=hud.getBoundingClientRect();if(!r.width||!r.height)return;settings.positions[id]=[Math.max(3,Math.min(97,(isWoW()&&settings.leftHanded?1-(v.clientX-r.left)/r.width:(v.clientX-r.left)/r.width)*100)),Math.max(6,Math.min(94,(v.clientY-r.top)/r.height*100))];layout();};release=()=>save();}
      else if(code==='act'){
        e.classList.add('held');const endAction=actionPress(slotIDs.indexOf(id));move=()=>{};
        release=v=>{e.classList.remove('held');endAction(v?.type==='pointerup'&&settings.ctPad);};
      }

      else if(code==='auto'){toggleAuto();move=()=>{};release=()=>{};}
      else if(isWoW()&&!menuMode&&(id==='wow_friend'||id==='wow_enemy'||(id==='interact'&&[4,5].includes(interactIndex())))){const i=code==='interact'?interactIndex():code;holdModifier(i,p,true);e.classList.add('held');move=()=>{};release=()=>{holdModifier(i,p,false);e.classList.remove('held');};}
      else if(isWoW()&&menuMode&&typeof code==='string'&&code.startsWith('shortcut:')){const list=[4,5,Number(code.slice(9))],owner={},started=performance.now();for(const i of list)holdModifier(i,owner,true);e.classList.add('held');move=()=>{};release=v=>{releaseShortcut(list,owner,started,v?.type==='pointerup');e.classList.remove('held');};}
      else if(isWoW()&&(menuMode||id.startsWith('wow_mod'))&&(code==='shoulders'||code==='triggers'||[4,5,6,7].includes(code))){const list=code==='shoulders'?[4,5]:code==='triggers'?[6,7]:[code];const sticky=settings.wowModifierToggle&&(code==='shoulders'||code==='triggers'||code===6||code===7);move=()=>{};if(sticky){toggleModifier(id,list,e);release=v=>{if(v?.type!=='pointerup')unlatchModifier(id);};}else{for(const i of list)holdModifier(i,p,true);e.classList.add('held');release=()=>{for(const i of list)holdModifier(i,p,false);e.classList.remove('held');};}}
      else if(code==='combined'){const r=e.getBoundingClientRect(),half=r.height*.40,origin=pedalOrigin(ev.clientY,r.top+r.height/2,half),center=origin.center;const throttle=7,brake=6;if(recording)recording.bucket[origin.floating?'pedalFloatingStarts':'pedalDirectStarts']++;const pressure=v=>{const q=combinedPressure(v.clientY,center,half,wowNum('cpCombinedDead',.08,.02,.2),wowNum('cpPedalCurve',1.45,.7,2),wowNum('cpBrakeCurve',.8,.5,2),wowNum('cpBrakeTravel',.75,.5,1),wowNum('cpBrakeDead',.04,.01,.15));if(q.gas>0){btn(brake,0);btn(throttle,q.gas);}else{btn(throttle,0);btn(brake,q.brake);}e.style.setProperty('--pedal-position',((1-q.raw)*50)+'%');e.dataset.pressure=String(Math.round(Math.max(q.gas,q.brake)*100));e.style.setProperty('--pedal-pressure',(Math.max(q.gas,q.brake)*100)+'%');e.classList.toggle('combined-forward',q.gas>0);e.classList.toggle('combined-back',q.brake>0);};pressure(ev);move=pressure;release=()=>{btn(7,0);btn(6,0);e.style.setProperty('--pedal-position','50%');e.dataset.pressure='0';e.style.setProperty('--pedal-pressure','0%');e.classList.remove('combined-forward');e.classList.remove('combined-back');};}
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
      const onend=v=>{if(v.pointerId===p){if(v.type!=='pointerup'){if(recording)recording.bucket.cancelByControl.button++;if(id==='cp_aim')clearCpAim();if(id==='cp_scan')clearCpScan();}v.stopPropagation();active.delete(p);end(v);}};
      route.move=onmove;route.end=onend;active.set(p,end);e.addEventListener('pointermove',onmove);e.addEventListener('pointerup',onend);e.addEventListener('pointercancel',onend);e.addEventListener('lostpointercapture',onend);
    };route.down=down;buttonRoutes.set(e,route);e.addEventListener('pointerdown',down);
    e.addEventListener('contextmenu',ev=>ev.preventDefault());
    // Prevent the overlay button gestures from also reaching the game's
    // document-level touch handlers. No listeners are added to the game surface.
    for(const type of ['touchstart','touchmove','touchend','touchcancel']) e.addEventListener(type,ev=>ev.stopPropagation(),{passive:true});
  }

  const foreverSteps=[
    ['AddOns at character select','Open AddOns if available. Keep your current selections noted. Use one action bar editor at a time. If Forever Controller Tweaks is listed, check its button assignments before changing them. Otherwise use the built-in Gamepad options.'],
    ['Connect movement','Enter the world somewhere safe. Expand the Cloud Touch toolbar. Use Power to connect if disconnected, and the eye to show hidden controls. In WoW Options, check Gamepad settings. Test walking and jumping before editing buttons.'],
    ['Fit the touch controls','The preset places movement on the left and Jump, Interact and auto-run on the right. It replaces those four positions and sizes and turns off mirroring. Undo restores the previous layout. Stream resolution stays unchanged.'],
    ['Clear the lower corners','In WoW Edit Mode, if available, duplicate your layout. Keep chat above the stick, bags along the bottom center, and the quest list short below the minimap. Place health and target frames above the middle. Save a separate layout.'],
    ['Set up action bars','In Gamepad options, check Action Bars and HUD Modifier. Leave the bottom right clear for the Warrior bar. Keep direct-tap abilities just inside the right-hand controls. Check Jump and Interact against the bindings below.'],
    ['Warrior action bars','Open Warrior action bars & Esc in the gear menu. Enable the bar and test one key. Bind matching WoW buttons. Hide unlearned abilities by tapping their icons in settings. Keep WoW bars visible until tested.'],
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
  function createForeverGuide(host,onLayout){
    let open=false,mini=false,right=false;
    const card=make('section','forever-guide'),title=make('strong'),detail=make('div'),info=make('div','fg-info');
    card.hidden=true;card.setAttribute('aria-label','WoW Forever setup');
    const row=make('div','fg-row'),nav=make('div','fg-row');
    const start=action('WoW Forever setup · 1376 × 640',()=>{
      if(profile!=='wow'||edit)return;
      reset('forever-guide');open=true;mini=false;panel.hidden=true;onLayout(false);render();
    });
    const move=action('Swap side',()=>{right=!right;render();});
    const fold=action('Hide',()=>{mini=!mini;render();});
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
    for(const type of ['pointerdown','pointerup','touchstart','touchend','click'])card.addEventListener(type,e=>e.stopPropagation());
    function render(){
      if(profile!=='wow'||edit)open=false;
      start.hidden=profile!=='wow';start.disabled=edit;
      card.hidden=!open||!panel.hidden;if(card.hidden)return;
      const i=index(),step=foreverSteps[i];
      card.classList.toggle('fg-right',right);card.classList.toggle('fg-mini',mini);
      fold.textContent=mini?'Setup '+(i+1)+'/'+foreverSteps.length:'Hide';
      for(const el of [move,close,select,title,detail,nav])el.hidden=mini;
      select.value=String(i);title.textContent='Step '+(i+1)+' of '+foreverSteps.length;
      detail.textContent=step[1];prev.disabled=i===0;next.textContent=i===foreverSteps.length-1?'Finish':'Next';
      apply.hidden=mini||i!==2||!!settings.ctBar;apply.textContent=settings.foreverUndo?'Undo preset':'Apply 1376 × 640 preset';
      const labels=['A','B','X','Y','LB','RB','LT','RT','View','Menu','LS','RS','↑','↓','←','→'];
      info.textContent=i===1?(enabled?'Virtual controller connected':'Virtual controller disconnected')+(visible?' · HUD visible':' · HUD hidden'):
        i===2?(settings.foreverUndo?'Preset applied · undo available':'Cloud Touch overlay only'):
        i===4?'Jump A · Interact '+labels[interactIndex()]:
        i===5&&settings.ctBar?activeSlots().map(i=>slotLabel(i)).join(' / '):'';
      if(settings.ctBar&&i===2){detail.textContent='Warrior bar active. Use Move controls to position individual buttons. Disable the bar to restore the previous layout.';info.textContent=activeSlots().length+' abilities · right thumb';}
      info.hidden=mini||!info.textContent;
    }
    return {start,render};
  }
  const retailSetupSteps = [
  {
    "title": "Before setup",
    "detail": "Leave combat. Back up Blizzard Edit Mode and ConsolePort profiles. Do not reset existing profiles or keybinds.",
    "command": ""
  },
  {
    "title": "Enable native gamepad",
    "detail": "Paste in Retail chat. In Options enable Interact Key. Keep Cloud Touch camera mode Native.",
    "command": "/console GamePadEnable 1"
  },
  {
    "title": "ConsolePort settings",
    "detail": "Open settings; if command is unrecognized, use addon compartment/minimap or Esc > Options > AddOns. Back up the existing profile.",
    "command": "/cp config"
  },
  {
    "title": "ConsolePort controls",
    "detail": "Bind A to Jump and X to Interact With Target (or your selected Cloud Touch button). Keep left-stick movement. Disable separate ConsolePort action bars and cursor emulation if they conflict with native touch or Bartender. Keep core controller support. Move or hide central menu strip if available.",
    "command": ""
  },
  {
    "title": "Bartender profile",
    "detail": "In Profiles create Cloud Touch Retail and copy your existing profile into it. Select this exact name. Lua edits below silently skip if in combat or wrong profile. If Lua is blocked, use the manual settings in each step.",
    "command": "/bt"
  },
  {
    "title": "Bartender main bar shape",
    "detail": "Bar 1: two rows, spacing 5. Preserve button count, paging and spells.",
    "command": "/run local d=Bartender4 and Bartender4.db;if InCombatLockdown() or not d or d:GetCurrentProfile()~=\"Cloud Touch Retail\" then return end;local b=d:GetNamespace(\"ActionBars\").profile.actionbars[1];b.rows=2;b.padding=5"
  },
  {
    "title": "Bartender main bar size",
    "detail": "Scale 1.2; show empty button grid. Adjust manually if too large.",
    "command": "/run local d=Bartender4 and Bartender4.db;if InCombatLockdown() or not d or d:GetCurrentProfile()~=\"Cloud Touch Retail\" then return end;local b=d:GetNamespace(\"ActionBars\").profile.actionbars[1];b.position.scale=1.2;b.showgrid=true"
  },
  {
    "title": "Bartender position",
    "detail": "Lower-right starting position. Unlock and drag to avoid Cloud Touch Jump/Interact; offsets depend on UI scale.",
    "command": "/run local d=Bartender4 and Bartender4.db;if InCombatLockdown() or not d or d:GetCurrentProfile()~=\"Cloud Touch Retail\" then return end;local b=d:GetNamespace(\"ActionBars\").profile.actionbars[1].position;b.point=\"BOTTOMRIGHT\";b.x=-240;b.y=110"
  },
  {
    "title": "Bartender apply",
    "detail": "Apply profile changes outside combat. If blocked, use profile UI or reload after saving.",
    "command": "/run local d=Bartender4 and Bartender4.db;if InCombatLockdown() or not d or d:GetCurrentProfile()~=\"Cloud Touch Retail\" then return end;Bartender4:UpdateModuleConfigs()"
  },
  {
    "title": "Bartender other bars",
    "detail": "Use a separate enabled bar for secondary spells and another for utility/mounts. Two rows, scale 1.0–1.2; position above or left of main bar. Do not alter paging or hide stance/pet/vehicle buttons. Move Micro Menu away from center, keep bags accessible, then lock bars.",
    "command": "/bt"
  },
  {
    "title": "Leatrix Plus",
    "detail": "Automation: enable automatic repairs and junk selling (review exclusions). Optionally enable quest acceptance/turn-in; review rewards. Enable larger quest text, enhanced minimap and combined addon buttons if available. Avoid conflicting bag/bar options.",
    "command": "/ltp"
  },
  {
    "title": "Bagnon settings",
    "detail": "Frame Settings > Inventory: 8–10 columns, item scale about 125%, quality borders, search and automatic vendor opening if available. Position center-right without covering movement.",
    "command": "/bgn options"
  },
  {
    "title": "Bagnon inventory test",
    "detail": "Open bags; test tap, left-drag and stationary hold/release. Verify bank and vendor behavior.",
    "command": "/bgn bags"
  },
  {
    "title": "Blizzard damage meter",
    "detail": "Enable native meter. If command fails: Esc > Options > Gameplay Enhancements > Damage Meter.",
    "command": "/console damageMeterEnabled 1"
  },
  {
    "title": "Blizzard Edit Mode",
    "detail": "Esc > Edit Mode. Duplicate your layout. Player/target frames upper-left, minimap upper-right, quest tracker right, compact meter below minimap, chat bottom-left. Keep center clear. Use built-in quest tracking and map waypoints; no TomTom or Details.",
    "command": ""
  },
  {
    "title": "Finalize",
    "detail": "Save and lock bars. Reload only if needed; test movement, Jump, Interact, abilities and inventory. Restore previous Bartender profile and Blizzard layout if unsuitable.",
    "command": "/reload"
  }
];
  function setToolbarExpanded(bar,button,expanded){
    bar.classList.toggle('toolbar-collapsed',!expanded);
    button.setAttribute('aria-expanded',String(expanded));
    setIcon(button,expanded?'up':'down',expanded?'Hide Cloud Touch toolbar':'Show Cloud Touch toolbar');
  }
  function mount(){
    if(root||!document.body)return;
    root=make('div');root.id='wow-touch-host';root.style.cssText='position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
    const sh=root.attachShadow({mode:'open'});const css=make('style');css.textContent=`
      *{box-sizing:border-box;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;font-family:system-ui,sans-serif}button{-webkit-tap-highlight-color:transparent;touch-action:none;cursor:pointer}button svg{width:62%;height:62%;pointer-events:none;filter:drop-shadow(0 1px 1px #000)}
.hud{position:absolute;inset:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);pointer-events:none}
      .ctrl,.rune{pointer-events:auto;display:grid;place-items:center;padding:0;color:#f4d99a;border:2px solid #b38a45;border-radius:12px;background:radial-gradient(ellipse at 40% 25%,#4c4032,#211914 60%,#0b0907);box-shadow:inset 0 0 0 1px #2a1d0d,inset 0 0 0 3px #72502c,0 2px 5px #0009}
      .ctrl{position:absolute;transform:translate(-50%,-50%)}.ctrl.shortcut-label{font-size:10px;line-height:1.05;text-align:center;overflow-wrap:anywhere;padding:2px;box-sizing:border-box}.ctrl.held,.rune.on{color:#fff2bd;border-color:#f6d68b;box-shadow:inset 0 0 8px #aa752c,0 0 7px #f2bd5755;opacity:1!important}.stick{border-radius:50%;background:radial-gradient(circle,#34291d99 0 50%,#21160dbb 51% 65%,#594427b3 66% 69%,#17120da0 70%);display:grid;place-items:center}.knob{width:43%;height:43%;border-radius:50%;border:1px solid #b38a45;background:radial-gradient(circle at 35% 30%,#a88a53,#44301c);display:grid;place-items:center;pointer-events:none;will-change:transform}.knob svg{width:70%;height:70%;opacity:.85}.swipe{border-radius:18px;border-style:dashed}.runes{position:absolute;top:max(5px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);display:flex;gap:4px;pointer-events:none}.rune{width:29px;height:29px;opacity:.78}.rune svg{width:58%;height:58%}.panel{position:absolute;z-index:4;top:45px;left:50%;transform:translateX(-50%);width:min(300px,90vw);max-height:calc(100% - 55px);overflow:auto;pointer-events:auto;background:linear-gradient(145deg,#30251b,#16110e);border:2px solid #b38a45;border-radius:10px;box-shadow:0 4px 18px #000b;color:#e9d9bb;padding:12px;touch-action:pan-y;font-size:12px}.panel h2{margin:0;font-family:Georgia,serif;color:#f4d99a;font-size:17px;letter-spacing:.5px}.panel label{display:block;margin:9px 0}.panel input[type=range]{display:block;width:100%;accent-color:#d5a954;touch-action:auto;margin:3px 0}.panel select{width:100%;background:#211910;color:#f4e0bd;border:1px solid #a37e42;border-radius:4px;padding:6px;touch-action:auto}.panel input[type=checkbox]{accent-color:#b38a45}.panel .line{display:flex;align-items:center;justify-content:space-between;gap:8px}.panel .line label{margin:5px 0}.panel .rune{width:34px;height:34px;flex-shrink:0}.panel details{border-top:1px solid #6b5133;margin-top:9px;padding-top:8px}.panel summary{cursor:pointer;color:#dbc28b}.panel .menu{background:#30251b;color:#f4d99a;border:1px solid #a37e42;border-radius:5px;padding:7px;touch-action:manipulation}.panel .hint{font-size:11px;line-height:1.4;color:#bfb198}.panel .status{font-size:11px;color:#e3c47d;line-height:1.4;white-space:pre-line;margin:7px 0}.menulabel{position:absolute;bottom:6%;font-size:9px;pointer-events:none}.hud.idle .ctrl:not(.held){opacity:.20!important}.editing .ctrl{outline:2px dashed #efcf7d;opacity:1!important}[hidden]{display:none!important}
      :host(.wow-simple) .ctrl.ct-action{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;border-radius:22%;font:700 13px/1 system-ui;background:#181611e8;overflow:hidden;opacity:max(.8,var(--normal-opacity))!important}
      .ct-action small{display:block;font:600 10px/1.1 system-ui;max-width:100%;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;color:#ffdfa4;pointer-events:none}
      :host(.wow-simple) .ctrl.ct-action,.panel .menu.ct-tile{border-radius:50%;color:#fff4cb;background:radial-gradient(at 38% 25%,var(--ember,#694434),#281811 80%);border:1.5px solid #d8ae6e;box-shadow:inset 0 0 0 2px #291909aa,0 1px 3px #000a;position:absolute}
      :host(.wow-simple) .ctrl.ct-action.ct-painted,.panel .menu.ct-tile.ct-painted{background:#160e09 url("data:image/webp;base64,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") var(--spell-pos)/400% 300% no-repeat;border-color:#e3b469;box-shadow:inset 0 0 0 1px #140900, inset 0 0 6px 1px #080400cc,0 1px 4px #000c}
      .ct-action b,.ct-tile b{position:absolute;bottom:4%;right:12%;background:#140b07ec;color:#ffedbc;font:bold 11px/1.12 system-ui;padding:0 3px;border-radius:5px;pointer-events:none}
      .ct-action small{position:absolute;top:4%;background:#140b07dc;padding:1px 3px;border-radius:5px}
      .panel .ct-list{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:4px;padding:6px 0}
      .panel .ct-list .menu.ct-tile{position:relative;display:flex;justify-content:center;width:100%;aspect-ratio:1;min-height:0;padding:0;margin:0}
      .ct-tile[aria-pressed=false]{opacity:.32;filter:grayscale(1)}
      :host(.wow-simple) .ctrl.ct-action.held{border-color:white;box-shadow:inset 0 0 14px #ffe189,0 0 5px #ff9c42}
      .round-wow{border-radius:50%}.chatnotice{position:absolute;top:40px;left:50%;transform:translateX(-50%);width:min(430px,85vw);background:#211910ed;border:1px solid #b38a45;border-radius:7px;padding:7px;color:#f4e0bd;font-size:11px;pointer-events:auto;z-index:5;line-height:1.35}.chatnotice button{background:#30251b;border:1px solid #b38a45;border-radius:5px;color:#f4d99a;padding:6px;margin:3px;touch-action:manipulation}.runes{z-index:7}:host(.wow-simple) .rune{width:38px;height:38px;opacity:.86}:host(.wow-simple) .runes{gap:6px}:host(.wow-simple) .panel{top:49px;width:min(365px,92vw);max-height:calc(100% - 57px);font-size:13px}:host(.wow-simple) .panel .menu{min-height:34px}:host(.wow-simple) .panel summary{padding:5px 0}.cameraGuide{position:fixed;pointer-events:none;border:2px dashed #e5ca89;background:#d5ad4320;color:#fff0c5;display:grid;place-items:center;font-size:14px;text-shadow:0 1px 3px black;z-index:3;border-radius:8px}

      :host(.wow-simple) .ctrl,:host(.wow-simple) .rune{background:#211c16;border:1.5px solid #c9ad72;box-shadow:none;border-radius:50%;color:#f6dfa9}
      :host(.wow-simple) .ctrl.held,:host(.wow-simple) .rune.on{background:#67502d;border-color:#ffe3a0;color:#fff5d6;opacity:1!important;box-shadow:none}
      :host(.wow-simple) .stick{background:#211c1688;border:1.5px solid #c9ad72}
      :host(.wow-simple) .knob{background:#a88a53;border:1px solid #dfc595;will-change:auto}
      :host(.wow-simple) button svg{filter:none}
      :host(.wow-simple) .runes>.rune{width:40px;height:40px;opacity:.78}
      :host(.wow-simple) .panel{top:52px;width:min(440px,92vw);max-height:calc(100% - 60px);background:#211c16;border:1px solid #a68b5c;box-shadow:none}
      :host(.wow-simple) .panel .menu{min-height:40px}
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
    const bar=make('div','runes toolbar-collapsed');
    let toolbarExpanded=false;
    const toolbarToggle=iconButton('down','Show Cloud Touch toolbar',()=>{toolbarExpanded=!toolbarExpanded;syncToolbar();});
    toolbarToggle.classList.add('toolbar-toggle');
    function syncToolbar(){setToolbarExpanded(bar,toolbarToggle,toolbarExpanded);modeHint.hidden=visible||!panel.hidden||!toolbarExpanded;}

    const power=iconButton('power','Connect controller',()=>{toggle(!enabled);toolbarExpanded=false;sync();});
    const eye=iconButton('eye','Hide controls / native touch',()=>{if(chatMode||wheelMode)return;reset();edit=false;visible=!visible;hud.hidden=!visible;hud.classList.remove('editing');panel.hidden=true;toolbarExpanded=false;sync();});
    const gear=iconButton('gear','Touch settings',()=>{reset('settings');panel.hidden=!panel.hidden;toolbarExpanded=false;sync();});const vehicleButton=iconButton('car','Switch Cyberpunk driving layout',()=>{if(profile==='cyberpunk'||profile==='cyberdrive')switchProfile(profile==='cyberpunk'?'cyberdrive':'cyberpunk');});const markerButton=iconButton('flag','Mark a gameplay problem',markProblem);markerButton.hidden=true;

    const modeHint=make('div','context-hint');modeHint.hidden=true;sh.append(modeHint);

    bar.append(power,eye,vehicleButton,markerButton,gear);bar.append(toolbarToggle);sh.append(bar);
    panel=make('div','panel');panel.hidden=true;const head=make('div','line');head.append(make('h2','','Touch controls · v1.1.199'),iconButton('close','Close settings',()=>{panel.hidden=true;sync();}));panel.append(head);status=make('div','status');panel.append(status);
    // Copy-only setup library. Never simulate typing or submit a command.
    const chatDetails=make('details');chatDetails.append(make('summary','','Chat / addon commands'));
    const chatText=make('textarea');chatText.maxLength=20000;chatText.setAttribute('aria-label','Chat command or addon import text');chatText.setAttribute('autocomplete','off');chatText.setAttribute('autocorrect','off');chatText.spellcheck=false;chatText.style.cssText='width:100%;min-height:65px;font-size:16px;user-select:text;-webkit-user-select:text;touch-action:auto;';
    for(const type of ['keydown','keyup','keypress','input','beforeinput','paste'])chatText.addEventListener(type,e=>e.stopPropagation());
    const chatStatus=make('div','hint','Copy a command, close settings, open WoW chat and use GeForce NOW Paste. Submit manually.');chatStatus.setAttribute('role','status');
    async function copySetupText(value,field){
      if(!value.trim()){chatStatus.textContent='No command for this step; follow the instructions.';return;}
      try{await navigator.clipboard.writeText(value);chatStatus.textContent='Copied. Close settings and use GeForce NOW Paste in the game. Verify before pressing Enter.';}
      catch(_){field.focus();field.select();chatStatus.textContent='Use Copy in the iOS selection menu, then GeForce NOW Paste.';}
    }
    const retailSetup=make('div'),stepSelect=make('select');stepSelect.setAttribute('aria-label','Retail interface setup step');
    for(const [i,step] of retailSetupSteps.entries()){const o=make('option','',String(i+1)+'. '+step.title);o.value=String(i);stepSelect.append(o);}
    const stepCount=make('div','hint'),stepDetail=make('div','hint'),stepCommand=make('textarea');stepCommand.readOnly=true;stepCommand.setAttribute('aria-label','Selected setup command');stepCommand.style.cssText='width:100%;min-height:64px;font-size:16px;user-select:text;-webkit-user-select:text;touch-action:auto;';
    for(const type of ['keydown','keyup','keypress','input','beforeinput','paste'])stepCommand.addEventListener(type,e=>e.stopPropagation());
    let setupIndex=0;
    const copyStep=action('Copy command',()=>copySetupText(retailSetupSteps[setupIndex].command,stepCommand));
    const previousStep=action('Previous',()=>{if(setupIndex>0){setupIndex--;renderSetupStep();}});
    const nextStep=action('Next',()=>{if(setupIndex<retailSetupSteps.length-1){setupIndex++;renderSetupStep();}});
    function renderSetupStep(){const step=retailSetupSteps[setupIndex];stepSelect.value=String(setupIndex);stepCount.textContent='Step '+(setupIndex+1)+' of '+retailSetupSteps.length;stepDetail.textContent=step.detail;stepCommand.value=step.command;stepCommand.hidden=!step.command;copyStep.disabled=!step.command;previousStep.disabled=setupIndex===0;nextStep.disabled=setupIndex===retailSetupSteps.length-1;chatStatus.textContent=step.command?'Copy, paste in WoW, verify, then advance.':'Manual setup step; advance after finishing.';}
    stepSelect.addEventListener('change',()=>{const n=Number(stepSelect.value);if(Number.isInteger(n)&&n>=0&&n<retailSetupSteps.length){setupIndex=n;renderSetupStep();}});
    retailSetup.append(make('h3','','Retail interface setup'),stepSelect,stepCount,stepDetail,stepCommand,copyStep,previousStep,nextStep);renderSetupStep();
    const copyChat=action('Copy custom text',()=>copySetupText(chatText.value,chatText));
    chatDetails.append(retailSetup,make('h3','','Custom command / import'),chatText,copyChat,chatStatus);panel.append(chatDetails);
    const profileLabel=make('label','','Game / control profile');const profileSelect=make('select');profileSelect.setAttribute('aria-label','Game / control profile');for(const [value,label] of [['wow','WoW Forever'],['wowretail','WoW Retail'],['cyberpunk','Cyberpunk 2077 — On foot'],['cyberdrive','Cyberpunk 2077 — Driving']]){const o=make('option','',label);o.value=value;profileSelect.append(o);}profileSelect.value=profile;profileLabel.append(profileSelect);panel.append(profileLabel);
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
    slider('Camera sensitivity','swipeGain',.4,4,.1);slider('Control size','size',.65,1.4,.05);slider('Control opacity','opacity',.2,1,.05);slider('Minimum digital tap (ms)','minimumTapMs',0,120,10);slider('Movement stick travel','moveTravel',.22,.55,.01);slider('Inventory hold (ms)','wowHoldMs',450,1000,50);slider('Inventory hold movement (px)','wowHoldTravel',8,20,1);slider('Mouse tap tolerance (px)','wowMouseSlop',4,16,1);slider('Aim sensitivity multiplier','cpAimScale',.2,1,.05);slider('Double-tap window (ms)','cpDoubleTap',180,400,10);slider('Double-tap distance (px)','cpTapDistance',40,120,5);slider('Weapon wheel travel (px)','cpRadialTravel',40,100,5);slider('Floating movement zone','cpMoveZone',.30,.60,.01);slider('Steering travel','cpSteerTravel',.35,1.8,.05);slider('Steering response','cpSteering',1,2.5,.05);slider('Throttle response','cpPedalCurve',.7,2,.05);slider('Brake travel','cpBrakeTravel',.5,1,.05);slider('Brake response','cpBrakeCurve',.5,2,.05);
    function select(label,k,values,host=panel){const l=make('label','',label);const e=make('select');e.setAttribute('aria-label',label);for(const [value,text] of values){const o=make('option','',text);o.value=value;e.append(o);}e.value=settings[k];e.addEventListener('change',()=>{reset();settings[k]=e.value;save();layout();sync();});l.append(e);host.append(l);controls[k]=e;}
    select('Camera mode','cameraMode',[['screen','Screen swipe (wide)'],['swipe','Dedicated swipe pad'],['joystick','Camera joystick'],['native','Native GeForce NOW touch']]);
    const editRow=make('div','line');const editButton=iconButton('edit','Move controls',()=>{if(wowNativeUi())setWowUiMode(false);reset();edit=!edit;visible=true;hud.hidden=false;hud.classList.toggle('editing',edit);panel.hidden=true;sync();});const resetButton=iconButton('reset','Reset control positions',()=>{reset();settings.positions={};settings.controlScales={};save();layout();});const editLabel=make('span','','Move / reset layout');editRow.append(editLabel,editButton,resetButton);panel.append(editRow);const wowUiHint=make('div','hint','Tap for left-click; hold still, then release for right-click. Move your finger to drag the camera, inventory or interface using native GeForce NOW touch. Screen swipe camera is optional in Camera mode.');panel.append(wowUiHint);const retailHint=make('div','hint','Retail setup (one time in game): /console GamePadEnable 1. Enable Interact Key and bind Interact With Target to the selected controller button (X by default); verify Jump is A. Use native action-bar taps and hold/release for inventory right-click. No ConsolePort addon required. Settings are separate from WoW Forever.');panel.append(retailHint);const witcherHint=make('div','hint','Witcher: hold A to sprint, LT for block/senses, LB for quick access. Hold RT with the game’s Quick Casting option enabled, then use its displayed button combinations. Swipe to turn; drag from a right-side combat button to turn while holding it. Tap Menu navigation on the toolbar for controller-based inventory navigation.');panel.append(witcherHint);
    const scaleDetails=make('details');scaleDetails.append(make('summary','','Individual control layout'));const scaleSelect=make('select'),scaleRange=make('input'),scaleLabel=make('label','','Selected control size');scaleSelect.setAttribute('aria-label','Control to resize');scaleRange.type='range';scaleRange.min='.6';scaleRange.max='1.6';scaleRange.step='.05';scaleRange.setAttribute('aria-label','Individual control size');scaleLabel.append(scaleRange);const positionX=make('input'),positionY=make('input');for(const [i,min,max,label] of [[positionX,3,97,'Horizontal position'],[positionY,6,94,'Vertical position']]){i.type='range';i.min=min;i.max=max;i.step=1;i.setAttribute('aria-label',label);}const xLabel=make('label','','Horizontal position'),yLabel=make('label','','Vertical position');xLabel.append(positionX);yLabel.append(positionY);scaleDetails.append(scaleSelect,scaleLabel,xLabel,yLabel,action('Reset selected control',()=>{if(resetIndividualLayout(scaleSelect.value)){reset();save();layout();refreshScaleEditor();}}));layoutWarning=make('div','hint','Layout overlap check');scaleDetails.append(layoutWarning);panel.append(scaleDetails);scaleDetails.addEventListener('toggle',()=>root.classList.toggle('layout-preview',scaleDetails.open));function refreshScaleEditor(){const selected=scaleSelect.value;scaleSelect.replaceChildren();for(const [id,,label] of config){const o=make('option','',gameplayLabels[id]||label);o.value=id;scaleSelect.append(o);}if(config.some(c=>c[0]===selected))scaleSelect.value=selected;scaleRange.value=controlScale(scaleSelect.value);refreshPositionEditor();}function refreshPositionEditor(){const row=config.find(c=>c[0]===scaleSelect.value);if(!row)return;const p=displayPosition(row[0],row[3],row[4]);positionX.value=Math.round(Math.max(3,Math.min(97,p[0])));positionY.value=Math.round(Math.max(6,Math.min(94,p[1])));}scaleSelect.addEventListener('change',()=>{scaleRange.value=controlScale(scaleSelect.value);refreshPositionEditor();});for(const i of [positionX,positionY])i.addEventListener('input',()=>{if(setIndividualPosition(scaleSelect.value,Number(positionX.value),Number(positionY.value))){save();layout();}});scaleRange.addEventListener('input',()=>{if(setIndividualScale(scaleSelect.value,Number(scaleRange.value))){save();layout();}});
    const advanced=make('details');advanced.append(make('summary','','Compatibility'));function check(label,k,host=advanced){const l=make('label');const i=make('input');i.type='checkbox';i.checked=!!settings[k];i.addEventListener('change',()=>{reset();settings[k]=i.checked;config=activeConfig();save();layout();refreshFade();sync();});l.append(i,document.createTextNode(' '+label));host.append(l);controls[k]=i;}
    check('Hold inventory item to right-click','wowHoldEnabled',panel);check('Tap to toggle aim','cpAimToggle',panel);check('Tap to toggle scanner','cpScanToggle',panel);check('Double-tap to fire','cpDoubleTapFire',panel);check('Always show Fire button','cpFireAlways',panel);check('Fade idle secondary controls','cpFadeExtras',panel);const wowSettings=make('details');wowSettings.append(make('summary','','WoW movement and camera'));
    const fine=make('details');fine.append(make('summary','','Fine tuning / bindings'));
    slider('Vertical sensitivity multiplier','verticalRatio',.25,1.5,.05,wowSettings);slider('Movement joystick size','wowMoveSize',.65,1.5,.05,wowSettings);slider('Jump button size','wowJumpSize',.65,1.5,.05,wowSettings);check('Steer while auto-running (pull back to stop)','wowSteerRun',wowSettings);panel.append(controls.wowSteerRun.parentElement);check('Fade idle controls','fadeControls',wowSettings);panel.append(controls.fadeControls.parentElement);check('Adaptive camera sensitivity','adaptiveCamera',wowSettings);
    wowSettings.append(make('div','hint','Ordinary taps remain native. Confirmed swipes suppress compatibility clicks. A second game-surface finger stays native.'));check('Precision swipe response','wowPrecision',wowSettings);check('Stabilize mainly horizontal swipes','wowHorizontalAssist',wowSettings);slider('Swipe noise filter (px)','swipeJitter',.2,2,.1,wowSettings);
    check('Show Interact button','wowInteract',wowSettings);select('Interact controller button','wowInteractBinding',[['2','X'],['3','Y'],['1','B'],['11','RS click'],['10','LS click'],['4','LB'],['5','RB'],['12','D-pad up'],['13','D-pad down'],['14','D-pad left'],['15','D-pad right']],wowSettings);
    slider('Swipe threshold (px)','wowSwipeThreshold',4,24,1,wowSettings);slider('Swipe stop time (ms)','swipeStop',25,100,5,wowSettings);wowSettings.append(make('div','hint','WoW uses native touches and stationary holds in regular gameplay mode.'));const mobileLayout=make('details');mobileLayout.append(make('summary','','WoW mobile layout'));
    mobileLayout.append(make('div','hint','Presets reposition local controls only.'));
    function applyLayoutPreset(p){if(!isWoW())return;reset('mobile-layout-preset');if(!settings.wowLayoutBackup)settings.wowLayoutBackup={positions:JSON.parse(JSON.stringify(settings.positions)),wowLayoutPreset:settings.wowLayoutPreset,opacity:settings.opacity};settings.wowLayoutPreset=p;settings.positions={...settings.positions,move:[12,79],autorun:[23,87],jump:[93,54],interact:[83,54]};if(p==='combat')Object.assign(settings.positions,{jump:[93,45],interact:[83,45]});settings.opacity=.45;for(const [k,e] of Object.entries(controls)){if(e.type==='checkbox')e.checked=!!settings[k];else e.value=settings[k];}save();layout();sync();}
    mobileLayout.append(action('Apply questing layout',()=>applyLayoutPreset('questing')),action('Apply combat layout',()=>applyLayoutPreset('combat')),action('Restore previous layout',()=>{if(!settings.wowLayoutBackup)return;reset('restore-layout');Object.assign(settings,settings.wowLayoutBackup);delete settings.wowLayoutBackup;for(const [k,e] of Object.entries(controls)){if(e.type==='checkbox')e.checked=!!settings[k];else e.value=settings[k];}save();layout();sync();}));
    for(const k of ['wowPrecision','wowHorizontalAssist','swipeJitter','wowInteractBinding','verticalRatio','wowMoveSize','wowJumpSize','wowSwipeThreshold','swipeStop'])fine.append(controls[k].parentElement);
    wowSettings.append(fine);panel.append(controls.verticalRatio.parentElement);panel.append(controls.wowInteractBinding.parentElement);
    // WoW tuning and reset/preset controls are not attached to the panel; retain stored calibration.
    check('Invert camera horizontally','invertX');check('Invert camera vertically','invertY');panel.append(controls.invertX.parentElement,controls.invertY.parentElement);check('Isolate swipe input','isolateSticks');check('Show auto-run','autoRunButton');select('Controller reporting','axisMode',[['snapshot','Snapshot'],['fresh','Fresh'],['live','Live']],advanced);advanced.append(make('div','hint','If taps or camera conflict, use Dedicated swipe pad or the native camera setting. Screen swipe requires a visible video/canvas. There are no static protected areas.'));panel.append(advanced);

    const cameraTuning=make('details');cameraTuning.append(make('summary','','Camera and movement precision'));for(const k of ['verticalRatio','invertX','invertY','cameraMode','moveTravel','cpAimScale','cpMoveZone'])cameraTuning.append(controls[k].parentElement);panel.append(cameraTuning);check('Sprint at joystick edge','cpSprintBoundary',panel);check('Drag combat controls to look','cpDragLook',panel);slider('Movement dead zone','deadzone',.01,.3,.01,panel);select('Movement response','moveCurve',[['linear','Linear'],['precision','Precision'],['fast','Fast']],panel);slider('Steering dead zone','cpSteerDead',.01,.10,.005,panel);check('Filter steering jitter','cpWheelFilter',panel);slider('Steering initial response','cpWheelResponse',0,.18,.01,panel);check('Mirror controls for left-handed use','leftHanded',panel);check('Dim secondary controls','cpHudQuiet',panel);check('Switch to on-foot layout after holding Exit','cpExitSwitch',panel);slider('Wheel visual scale','cpWheelVisualScale',.65,1,.05,panel);const profileTuning=make('details');profileTuning.append(make('summary','','Game-specific controls'));for(const k of ['wowHoldEnabled','wowHoldMs','wowHoldTravel','wowMouseSlop','wowInteractBinding','wowSteerRun','fadeControls','cpAimToggle','cpScanToggle','cpDoubleTapFire','cpDoubleTap','cpTapDistance','cpFireAlways','cpRadialTravel','cpFadeExtras','cpSteerTravel','cpSteering','cpPedalCurve','cpBrakeTravel','cpBrakeCurve','cpSprintBoundary','cpDragLook','deadzone','moveCurve','cpSteerDead','cpWheelFilter','cpWheelResponse','autoRunButton','wowInteract','leftHanded','cpHudQuiet','cpExitSwitch','cpWheelVisualScale','axisMode'])profileTuning.append(controls[k].parentElement);panel.append(profileTuning);
    const recorder=make('details');recorder.append(make('summary','','Live gameplay analysis'));
    recorder.append(make('div','hint','Optional, off by default. Logs controller inputs and stream playback counters (no video capture) for up to 20 minutes, checkpoints locally every 10 seconds, and keeps only the latest report. No screen content, typed text, URLs, account data or automatic uploads. Choose a problem category, then tap the flag during gameplay. Live local analysis updates every two seconds and suggests tests, never changes controls. Export JSON when done; a partial report can survive refresh.'));
    const livePill=make('div');livePill.hidden=true;livePill.style.cssText='position:absolute;top:calc(max(5px,env(safe-area-inset-top)) + 43px);left:50%;transform:translateX(-50%);padding:3px 7px;max-width:90vw;background:#211910df;color:#f4e0bd;font-size:10px;border-radius:5px;pointer-events:none;white-space:nowrap;z-index:2';sh.append(livePill);const liveDetails=make('div','status');const recStatus=make('div','status'),recText=make('textarea');recText.readOnly=true;recText.hidden=true;recText.style.cssText='width:100%;height:90px;user-select:text;-webkit-user-select:text;touch-action:auto;';
    const startRec=action('Start recording',()=>{if(report&&!confirm('Discard the previous diagnostic report?'))return;startRecording();});
    const stopRec=action('Stop',()=>stopRecording());
    const markerLabel=make('label','','Problem category for flag');const markerSelect=make('select');for(const [v,t] of [['general','General issue'],['steering-test-start','Steering test start'],['steering-test-end','Steering test end'],['steering-lag','Steering lag'],['pedal-control','Pedal control'],['camera-lag','Camera lag'],['camera-direction','Camera direction'],['movement','Movement / auto-run'],['missed-button','Missed button'],['menu-dialogue','Menu / dialogue'],['touch-accuracy','Touch accuracy'],['unexpected-ui','Unexpected UI'],['stream-stutter','Stream stutter'],['layout','Layout']]){const o=make('option','',t);o.value=v;markerSelect.append(o);}markerSelect.value=markerType;markerSelect.addEventListener('change',()=>markerType=markerSelect.value);markerLabel.append(markerSelect);
    const copyRec=action('Copy report',async()=>{if(!report)return;const text=JSON.stringify(report);try{await navigator.clipboard.writeText(text);recStatus.textContent='Report copied.';}catch(_){recText.hidden=false;recText.value=text;recText.focus();recText.select();recStatus.textContent='Select and copy the report manually.';}});
    const saveRec=action('Save JSON',()=>{if(!report)return;const blob=new Blob([JSON.stringify(report,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob);const a=make('a');a.href=url;a.download='Cloud-Touch-v'+(/^[\d.]+$/.test(report.scriptVersion)?report.scriptVersion:'unknown')+'-diagnostics.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);});
    const clearRec=action('Clear',()=>{if(recording)stopRecording();report=null;try{localStorage.removeItem(DIAG_KEY);checkpointState='';}catch(_){checkpointState='Could not clear local storage';}recText.value='';recText.hidden=true;recordRefresh();});
    for(const e of [startRec,stopRec,copyRec,saveRec,clearRec])e.style.cssText='background:#30251b;border:1px solid #a37e42;color:#f4d99a;border-radius:5px;padding:8px 6px;margin:3px;touch-action:manipulation;font-size:11px;';
    recordRefresh=()=>{const a=analyzeRecent(recording?.samples||report?.samples||[]);livePill.hidden=!recording||document.hidden||!panel.hidden;livePill.textContent=isCyber()?'REC '+Math.floor((performance.now()-(recording?.start??performance.now()))/1000)+'s':'REC · '+(a.samples<2?'collecting':(a.videoFps===null?'':a.videoFps+' fps · ')+(a.axisMeanMs===null?'':a.axisMeanMs+' ms local · ')+(a.findings.length?a.findings.length+' flags':'no threshold flags'));liveDetails.textContent=a.samples<2?'Collecting comparable active samples…':('Recent '+Math.round(a.windowMs/1000)+'s · '+a.profile+' · '+a.pollsPerSecond+' polls/s\n'+(a.axisMeanMs===null?'No measured axis delay':a.axisMeanMs+' ms local axis-to-poll')+(a.steeringPollMeanMs==null?'':' · steering '+a.steeringPollMeanMs+' ms')+' · '+a.missedPresses+'/'+a.releasedPresses+' locally missed releases\n'+(a.videoFps===null?'Video stats unavailable':a.videoFps+' fps · '+a.videoDropPct+'% dropped')+'\n'+(a.findings.length?a.findings.map(f=>f.evidence+' — '+f.proposal).join('\n'):'No heuristic threshold flags; not proof of correct remote input.'));markerButton.hidden=!recording;markerButton.classList.toggle('on',!!recording);startRec.disabled=!!recording;stopRec.disabled=!recording;copyRec.disabled=saveRec.disabled=!report;recStatus.textContent=recording?`Recording · ${Math.round((performance.now()-recording.start)/1000)}s · ${recording.markers.length} marked problems`:report?`Report ready · ${report.samples.length} samples · ${report.markers.length} marked problems`:'Not recording';if(checkpointState)recStatus.textContent+=' · '+checkpointState;if(report&&!report.complete)recStatus.textContent+=' · Recovered partial report';};
    recorder.append(recStatus,liveDetails,markerLabel,startRec,stopRec,copyRec,saveRec,clearRec,recText);panel.append(recorder);recordRefresh();
    diagnostics=make('div','hint');diagnostics.style.whiteSpace='pre-line';recorder.append(diagnostics);sh.append(panel);document.body.append(root);window.addEventListener('resize',()=>{reset('resize');layout();});visible=true;hud.hidden=false;layout();
    const done=iconButton('check','Finish editing',()=>{reset();edit=false;toolbarExpanded=false;hud.classList.remove('editing');layout();sync();});done.classList.add('toolbar-done');done.hidden=true;bar.append(done);
    function sync(){actionEditor.render();foreverGuide.render();chatDetails.hidden=!isWoW();retailSetup.hidden=profile!=='wowretail';for(const refresh of sliderReadouts.values())refresh();refreshScaleEditor();root.classList.toggle('wow-native-ui',wowNativeUi());wowUiHint.hidden=!isWoW();retailHint.hidden=profile!=='wowretail';witcherHint.hidden=profile!=='witcher';root.classList.toggle('cp-fade-extras',isCyber()&&settings.cpFadeExtras);syncToolbar();modeHint.textContent='Native touch · tap eye to resume';root.classList.toggle('settings-open',!panel.hidden);root.classList.toggle('cyber-simple',isCyber());root.classList.toggle('cyber-labels',false);root.classList.toggle('witcher-simple',profile==='witcher');for(const k of ['swipeGain','size','opacity'])controls[k].parentElement.hidden=false;controls.cameraMode.parentElement.hidden=!isWoW();controls.wowHoldMs.parentElement.hidden=!isWoW()||settings.wowHoldEnabled===false;controls.wowHoldEnabled.parentElement.hidden=!isWoW();controls.wowHoldTravel.parentElement.hidden=!isWoW()||settings.wowHoldEnabled===false;controls.wowMouseSlop.parentElement.hidden=!isWoW();controls.wowInteractBinding.parentElement.hidden=!isWoW();controls.wowSteerRun.parentElement.hidden=!isWoW();controls.fadeControls.parentElement.hidden=!isWoW();controls.cpFadeExtras.parentElement.hidden=!isCyber();controls.cpAimToggle.parentElement.hidden=profile!=='cyberpunk';controls.cpScanToggle.parentElement.hidden=profile!=='cyberpunk';controls.cpDoubleTapFire.parentElement.hidden=profile!=='cyberpunk';controls.cpFireAlways.parentElement.hidden=profile!=='cyberpunk';controls.cpAimScale.parentElement.hidden=profile!=='cyberpunk';controls.cpDoubleTap.parentElement.hidden=profile!=='cyberpunk';controls.cpTapDistance.parentElement.hidden=profile!=='cyberpunk';controls.cpRadialTravel.parentElement.hidden=profile!=='cyberpunk';controls.cpMoveZone.parentElement.hidden=!isCyber();controls.moveTravel.parentElement.hidden=profile==='cyberdrive';controls.cpSteerTravel.parentElement.hidden=profile!=='cyberdrive';controls.cpSteering.parentElement.hidden=profile!=='cyberdrive';controls.cpPedalCurve.parentElement.hidden=profile!=='cyberdrive';controls.cpBrakeTravel.parentElement.hidden=profile!=='cyberdrive';controls.cpBrakeCurve.parentElement.hidden=profile!=='cyberdrive';controls.cpSprintBoundary.parentElement.hidden=profile!=='cyberpunk';controls.cpDragLook.parentElement.hidden=profile!=='cyberpunk';controls.deadzone.parentElement.hidden=profile==='cyberdrive';controls.moveCurve.parentElement.hidden=profile==='cyberdrive';controls.cpSteerDead.parentElement.hidden=profile!=='cyberdrive';controls.cpWheelFilter.parentElement.hidden=profile!=='cyberdrive';controls.cpWheelResponse.parentElement.hidden=profile!=='cyberdrive';controls.wowInteract.parentElement.hidden=!isWoW();controls.leftHanded.parentElement.hidden=!isWoW();controls.cpHudQuiet.parentElement.hidden=!isCyber();controls.cpExitSwitch.parentElement.hidden=profile!=='cyberdrive';controls.cpWheelVisualScale.parentElement.hidden=profile!=='cyberdrive';controls.axisMode.parentElement.hidden=false;advanced.hidden=fixedProfile();resetButton.hidden=false;editLabel.textContent=fixedProfile()?'Move controls':'Move / reset layout';mobileLayout.hidden=true;controls.autoRunButton.parentElement.hidden=!isWoW();wowSettings.hidden=true;if(!fadingEnabled()||edit||!visible){hud.classList.remove('idle');clearTimeout(fadeTimer);fadeTimer=null;}vehicleButton.hidden=menuMode||!['cyberpunk','cyberdrive'].includes(profile);vehicleButton.classList.toggle('on',profile==='cyberdrive');vehicleButton.setAttribute('aria-pressed',String(profile==='cyberdrive'));setIcon(vehicleButton,'car',profile==='cyberdrive'?'Switch Cyberpunk on-foot layout':'Switch Cyberpunk driving layout');power.classList.toggle('on',enabled);setIcon(power,'power',enabled?'Disconnect controller':'Connect controller');setIcon(eye,visible?'eye':'hidden',visible?'Native mouse / touch mode':'Resume gameplay controls');eye.setAttribute('aria-pressed',String(!visible));gear.classList.toggle('on',!panel.hidden);done.hidden=!edit;power.hidden=(isCyber()&&enabled)||chatMode;eye.hidden=chatMode;gear.hidden=false;vehicleButton.hidden=!isCyber()||!visible;root.classList.toggle('wow-simple',isWoW());update();if(!panel.hidden)status.textContent+=(settings.cameraMode==='screen'?'\nStream surface: '+(streamBounds()?'detected':'not detected'):'');}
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
    sync();refreshFade();setInterval(()=>{if(!document.hidden&&(!panel.hidden||lab)){update();if(!panel.hidden&&settings.cameraMode==='screen')status.textContent+='\nStream surface: '+(hitStream()?'detected':'not detected');}},750);
    // Keep normal lifecycle input safety; never inspect or resume GFN prompts.
    window.addEventListener('pageshow',ev=>{if(ev.persisted)reset('bfcache-restore');layout();refreshFade();});
    window.addEventListener('resize',layout);
  }
  if(document.body)mount();else document.addEventListener('DOMContentLoaded',mount,{once:true});
})();
