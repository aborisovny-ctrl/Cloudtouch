// ==UserScript==
// @name         Cloud Touch — WoW / FPS / Action RPG
// @namespace    local.wow.touch
// @version      1.1.200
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
  function buildReport(r,complete,reason){return {format:'cloud-touch-diagnostics-v2',scriptVersion:'1.1.200',complete,reason,durationMs:Math.round(performance.now()-r.start),samplePeriodMs:DIAG_INTERVAL,histogramUpperBoundsMs:limits,initial:r.initial,final:recordConfig(),configChanges:r.configChanges,markers:r.markers,sessionEvents:r.sessionEvents||[],touchRouting:r.touchRouting||[],touchRoutingOmitted:r.touchRoutingOmitted||0,mouseTransport:rtcProbe.snapshot(),samples:r.samples,recentAnalysis:analyzeRecent(r.samples),unfinishedButtonPresses:r.press.map(p=>!!p),limitations:'Controller API polls and video statistics are local observations, not proof of remote input or end-to-end latency. Steering event timestamp age is a browser-clock estimate, not verified hardware or touch-delivery latency; invalid, future, >=1000ms and non-monotonic timestamps are counted separately. Touch events use the latest matching changedTouches entry; pointer coalescing is used only when a newer sample is exposed. Loop delay includes background throttling. Camera reversals can be intentional. Touch routing includes rounded stream-relative positions, local event types and routing decisions, not screenshots or remote input confirmation.'};}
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
    panel=make('div','panel');panel.hidden=true;const head=make('div','line');head.append(make('h2','','Touch controls · v1.1.200'),iconButton('close','Close settings',()=>{panel.hidden=true;sync();}));panel.append(head);status=make('div','status');panel.append(status);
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
