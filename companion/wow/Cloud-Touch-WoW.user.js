// ==UserScript==
// @name         Cloud Touch — WoW Forever
// @namespace    local.cloudtouch.forever
// @version      1.1.257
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
  const version='1.1.257';
  // Explicit, local-only test session. Fixed-size counters; no input history,
  // game pixels, chat, key identities, packet data, network or storage.
  const geometry=v=>{
    if(!v||!Number.isFinite(v.width)||!Number.isFinite(v.height)||v.width<=0||v.height<=0)return null;
    const g={width:Math.round(v.width),height:Math.round(v.height)};
    if(Number.isFinite(v.visualWidth)&&v.visualWidth>0&&Number.isFinite(v.visualHeight)&&v.visualHeight>0){
      g.visualWidth=Math.round(v.visualWidth);g.visualHeight=Math.round(v.visualHeight);
    }
    return g;
  };
  const orientation=g=>!g?'unknown':g.width===g.height?'square':g.width>g.height?'landscape':'portrait';
  const sameGeometry=(a,b)=>!!a&&!!b&&a.width===b.width&&a.height===b.height&&a.visualWidth===b.visualWidth&&a.visualHeight===b.visualHeight;
  const viewportRelation=(a,b)=>!a||!b?'unknown':orientation(a)!==orientation(b)?'orientationChanged':sameGeometry(a,b)?'unchanged':'resized';
  // Only duplicate layout events are suppressed; unknown geometry fails open.
  function createLayoutResetGate(initial){
    let previous=geometry(initial);
    return viewport=>{
      const next=geometry(viewport),duplicate=sameGeometry(previous,next);
      previous=next;
      return !duplicate;
    };
  }
  function createGameplayAnalysis(clock,schedule=setTimeout,unschedule=clearTimeout){
    const limit=30*60*1000,claimStep=5,claimCap=2000;
    const speedBands=['slow','medium','fast','flick'],directions=['horizontal','vertical','diagonal'];
    const bucket=()=>({samples:0,saturated:0,saturatedX:0,saturatedY:0});
    const layoutCounts=()=>({events:0,duplicateEventsSkipped:0,duplicateWhileInputActive:0,resize:0,orientationchange:0,unchanged:0,resized:0,orientationChanged:0,unknown:0,whileInputActive:0,whilePiP:0,windowGeometryChanges:0,visualGeometryChanges:0,visualOnlyResets:0,visualViewportEvents:0,visualViewportChanges:0});
    const connectionCounts=()=>({manual:0,physicalHandoff:0,observed:0});
    const streak=()=>({runs:0,totalMs:0,maxMs:0,maxConsecutiveSamples:0,start:null,samples:0});
    const streakKeys=['any','horizontalAxis','verticalAxis','flick'];
    const idleCounts=()=>({endedNormally:0,resumedAfterPause:0,quickResumes:0,interruptedBeforeResume:0,unresolved:0,totalResumeMs:0,maxResumeMs:0});
    const pct=(n,d)=>d>0?Math.round(1000*n/d)/10:null;
    function trackStreak(t,on,now){
      if(on){if(t.start===null){t.start=now;t.samples=0;}t.samples++;return;}
      if(t.start===null)return;
      const duration=Math.max(0,now-t.start);
      t.runs++;t.totalMs+=duration;t.maxMs=Math.max(t.maxMs,duration);
      t.maxConsecutiveSamples=Math.max(t.maxConsecutiveSamples,t.samples);t.start=null;t.samples=0;
    }
    function closeStreaks(a,now){for(const k of streakKeys)trackStreak(a.streaks[k],false,now);}
    function streakReport(t){return {runs:t.runs,totalMs:Math.round(t.totalMs),averageMs:t.runs?Math.round(t.totalMs/t.runs):null,maxMs:t.runs?Math.round(t.maxMs):null,maxConsecutiveSamples:t.maxConsecutiveSamples};}
    function resolveIdle(a,outcome,now){
      const pending=a.pendingIdle;if(!pending)return;a.pendingIdle=null;
      if(outcome==='resume'){
        const gap=Math.max(0,now-pending.at);
        a.idle[gap<=pending.delay?'quickResumes':'resumedAfterPause']++;
        a.idle.totalResumeMs+=gap;a.idle.maxResumeMs=Math.max(a.idle.maxResumeMs,gap);
      }else a.idle[outcome]++;
    }
    const sessionTime=a=>Math.max(a.start,Math.min(clock(),a.start+limit));
    const fields=['cameraClaims','pointerClaims','cameraSamples','cameraWhileMoving','cameraWhileBags','cameraSaturated','cameraInterrupted','cameraRecoveries','cameraIdleStops','movementStarts','movementCancels','autoToggles','bagsOpened','bagsClosed','rightAttempts','rightSent','rightTimeouts','rightCanceled','rightFailed','keySent','keyBlocked','padButtonPresses','focusResets','layoutResets','pipAttempts','pipFailures','polls','activePolls','longActivePollGaps'];
    let session=null,finished=null,timer=null,previousPoll=null,serial=0;
    const bounded=(n,max=60000)=>Number.isFinite(n)?Math.round(Math.max(0,Math.min(max,n))):0;
    function start(config={},onExpire=()=>{}){
      if(session)return false;
      const numeric={};
      for(const k of ['screenTurnGain','swipeGain','swipeStop','wowMouseSlop','verticalRatio','size','opacity','rightOffsetX','rightOffsetY','width','height'])
        if(Number.isFinite(config[k]))numeric[k]=Math.round(config[k]*100)/100;
      const flags={};
      for(const k of ['controllerInstalled','controllerConnected','precision','adaptive','autoRunButton','directKeys'])
        if(typeof config[k]==='boolean')flags[k]=config[k];
      const now=clock(),initial=geometry(config),connected=typeof config.controllerConnected==='boolean'?config.controllerConnected:null;
      session={id:++serial,start:now,config:{...numeric,...flags},counts:Object.fromEntries(fields.map(k=>[k,0])),claimTotal:0,claimMax:0,pollMax:0,
        claimHistogram:new Uint32Array(claimCap/claimStep+1),
        cameraDetail:Object.fromEntries(directions.map(d=>[d,Object.fromEntries(speedBands.map(b=>[b,bucket()]))])),
        streaks:Object.fromEntries(streakKeys.map(k=>[k,streak()])),idle:idleCounts(),pendingIdle:null,
        layout:{...layoutCounts(),initial,lastReset:initial,lastObserved:initial,lastVisual:initial},
        controller:{startConnected:connected,connected,at:now,connectedMs:0,disconnectedMs:0,unknownMs:0,connects:0,disconnects:0,causes:connectionCounts()}};

      finished=null;previousPoll=null;
      timer=schedule(()=>{stop('30-minute limit');onExpire();},limit);
      return true;
    }
    function mark(name){
      if(session&&Object.prototype.hasOwnProperty.call(session.counts,name))session.counts[name]++;
    }
    function claim(ms,pointer){
      if(!session)return;
      closeStreaks(session,sessionTime(session));resolveIdle(session,'interruptedBeforeResume',sessionTime(session));
      mark('cameraClaims');if(pointer)mark('pointerClaims');
      const delay=bounded(ms);session.claimTotal+=delay;session.claimMax=Math.max(session.claimMax,delay);
      session.claimHistogram[Math.min(claimCap/claimStep,Math.ceil(delay/claimStep))]++;
    }
    function camera(moving,bags,saturated,dx,dy,dt,ax,ay){
      if(!session)return;
      mark('cameraSamples');if(moving)mark('cameraWhileMoving');if(bags)mark('cameraWhileBags');if(saturated)mark('cameraSaturated');
      // Only fixed-size aggregate buckets: no coordinates, vectors or per-event history retained.
      const now=sessionTime(session);resolveIdle(session,'resume',now);
      if(![dx,dy,dt,ax,ay].every(Number.isFinite)){closeStreaks(session,now);return;}
      const x=Math.abs(dx),y=Math.abs(dy),speed=Math.hypot(x,y)/Math.max(8,Math.min(80,dt));
      const d=x>=2*y?'horizontal':y>=2*x?'vertical':'diagonal';
      const b=speed<.12?'slow':speed<.45?'medium':speed<.9?'fast':'flick';
      const row=session.cameraDetail[d][b],satX=Math.abs(ax)>.98,satY=Math.abs(ay)>.98;
      row.samples++;if(satX||satY)row.saturated++;if(satX)row.saturatedX++;if(satY)row.saturatedY++;
      trackStreak(session.streaks.any,satX||satY,now);
      trackStreak(session.streaks.horizontalAxis,satX,now);
      trackStreak(session.streaks.verticalAxis,satY,now);
      trackStreak(session.streaks.flick,b==='flick'&&(satX||satY),now);
    }
    function cameraStop(reason,claimed,idleDelay){
      if(!session)return;
      const a=session,now=sessionTime(a);closeStreaks(a,now);
      if(reason==='idle'&&claimed){
        resolveIdle(a,'unresolved',now);mark('cameraIdleStops');
        a.pendingIdle={at:now,delay:Number.isFinite(idleDelay)?Math.max(25,Math.min(100,idleDelay)):50};
      }else if(reason!=='idle'){
        resolveIdle(a,reason==='end'||reason==='pointerup'?'endedNormally':'interruptedBeforeResume',now);
      }
    }
    function layoutReset(reason,viewport,inputActive,pip,skipped=false){
      if(!session||!['resize','orientationchange'].includes(reason))return;
      const a=session.layout,g=geometry(viewport);
      a.events++;
      if(skipped){a.duplicateEventsSkipped++;if(inputActive)a.duplicateWhileInputActive++;if(g)a.lastObserved=g;return;}
      mark('layoutResets');a[reason]++;a[viewportRelation(a.lastReset,g)]++;
      if(a.lastReset&&g){
        const windowChanged=a.lastReset.width!==g.width||a.lastReset.height!==g.height;
        const visualKnown=a.lastReset.visualWidth!==undefined&&g.visualWidth!==undefined;
        const visualChanged=visualKnown&&(a.lastReset.visualWidth!==g.visualWidth||a.lastReset.visualHeight!==g.visualHeight);
        if(windowChanged)a.windowGeometryChanges++;
        if(visualChanged){a.visualGeometryChanges++;if(!windowChanged)a.visualOnlyResets++;}
      }
      if(inputActive)a.whileInputActive++;if(pip)a.whilePiP++;
      a.lastReset=g;if(g)a.lastObserved=g;
    }
    function visualResize(viewport){
      if(!session)return;
      const a=session.layout,g=geometry(viewport);
      a.visualViewportEvents++;
      if(g&&a.lastVisual&&(g.visualWidth!==a.lastVisual.visualWidth||g.visualHeight!==a.lastVisual.visualHeight))a.visualViewportChanges++;
      a.lastVisual=g;if(g)a.lastObserved=g;
    }
    function accrueConnection(a,now){
      const dt=Math.max(0,now-a.at);
      a[a.connected===true?'connectedMs':a.connected===false?'disconnectedMs':'unknownMs']+=dt;a.at=now;
    }
    function connection(connected,cause='manual'){
      if(!session||typeof connected!=='boolean')return;
      const a=session.controller;
      if(connected===a.connected)return;
      accrueConnection(a,Math.min(clock(),session.start+limit));
      a.connected=connected;a[connected?'connects':'disconnects']++;
      a.causes[cause==='physical-handoff'?'physicalHandoff':cause==='observed'?'observed':'manual']++;
    }
    function percentile(a,p){
      if(!a.counts.cameraClaims)return null;
      const target=Math.ceil(p*a.counts.cameraClaims);let sum=0;
      for(let i=0;i<a.claimHistogram.length;i++){sum+=a.claimHistogram[i];if(sum>=target)return i*claimStep;}
      return claimCap;
    }
    function poll(active){
      if(!session)return;
      mark('polls');
      if(!active){previousPoll=null;return;}
      mark('activePolls');
      const now=clock();
      if(previousPoll!==null){
        const gap=bounded(now-previousPoll);session.pollMax=Math.max(session.pollMax,gap);
        if(gap>100)mark('longActivePollGaps');
      }
      previousPoll=now;
    }
    function stop(reason='manual'){
      if(!session)return;
      const a=session,now=sessionTime(a);session=null;previousPoll=null;unschedule(timer);timer=null;
      closeStreaks(a,now);resolveIdle(a,'unresolved',now);
      accrueConnection(a.controller,now);
      const c=a.counts,notes=[];
      if(!c.polls)notes.push('No active gamepad reads observed. Check controller connection and test during actual gameplay.');
      else if(!c.activePolls&&(c.cameraSamples||c.movementStarts))notes.push('Movement was attempted but no active-axis reads were observed. Investigate local controller handoff.');
      if(c.longActivePollGaps)notes.push('Local active-gamepad polling had gaps over 100 ms. Check Safari load or input polling; this is not network latency.');
      if(c.cameraRecoveries||c.cameraInterrupted)notes.push('Camera interruptions or recoveries observed. Retest after looting and with two fingers.');
      if(c.cameraSamples>=20&&c.cameraSaturated/c.cameraSamples>.55)notes.push('Camera output frequently reached its limit. Compare the speed and direction buckets before changing the response curve.');
      if(a.layout.duplicateEventsSkipped)notes.push('Duplicate resize/orientation events were ignored without releasing input.');
      if(a.layout.unchanged)notes.push('A layout reset was accepted despite unchanged session geometry; check the first event or unavailable prior geometry.');
      if(a.idle.quickResumes)notes.push('Some idle stops were followed by quick motion resumes. These are possible unwanted stops, not confirmed gameplay interruptions.');
      if(a.layout.whileInputActive)notes.push('Layout resets occurred during active input. Existing safety releases are still enabled.');
      if(a.controller.startConnected===false&&a.controller.connects)notes.push('The controller was enabled after analysis began; the initial disconnected state is not a persistent fault.');
      if(c.cameraClaims>=5&&a.claimTotal/c.cameraClaims>100)notes.push('Swipe claims often took time. Compare slow swipes before changing the threshold; finger speed affects this measure.');
      if(c.rightTimeouts||c.rightFailed)notes.push('Some right-click attempts did not complete locally. Retest equipment use and vendors.');
      if(c.rightAttempts>c.rightSent+c.rightCanceled+c.rightTimeouts+c.rightFailed)notes.push('Some right-click outcomes were not observed before the test ended.');
      if(c.keyBlocked)notes.push('Some direct-key actions were blocked locally (focus or an already-held key). Retest utility and ability taps.');
      if(c.pipFailures)notes.push('Picture in Picture failures observed. Check video compatibility before changing controls.');
      if(!c.cameraClaims||!c.movementStarts||!c.rightAttempts)notes.push('Not every control was exercised. Include camera, movement and right-click in the next test.');
      if(!notes.length)notes.push('No listed local warning triggered. Compare with actual gameplay; this does not prove server-side success.');
      const cc=a.controller,l=a.layout,idle=a.idle,resumes=idle.quickResumes+idle.resumedAfterPause;
      const rate=rows=>pct(rows.reduce((n,r)=>n+r.saturated,0),rows.reduce((n,r)=>n+r.samples,0));
      const summary={
        cameraSaturationPercent:pct(c.cameraSaturated,c.cameraSamples),
        saturationPercentByDirection:Object.fromEntries(directions.map(d=>[d,rate(speedBands.map(b=>a.cameraDetail[d][b]))])),
        saturationPercentBySpeed:Object.fromEntries(speedBands.map(b=>[b,rate(directions.map(d=>a.cameraDetail[d][b]))])),
        duplicateLayoutResetPercent:pct(l.duplicateEventsSkipped,l.events),
        controllerUptimePercent:pct(cc.connectedMs,cc.connectedMs+cc.disconnectedMs+cc.unknownMs),
        controllerUnknownPercent:pct(cc.unknownMs,cc.connectedMs+cc.disconnectedMs+cc.unknownMs)
      };
      finished={schema:3,version,elapsedSeconds:Math.round((now-a.start)/1000),summary,
        ended:reason==='30-minute limit'?'30-minute limit':'manual',settings:a.config,counts:{...c},
        averageSwipeClaimMs:c.cameraClaims?Math.round(a.claimTotal/c.cameraClaims):null,maxSwipeClaimMs:c.cameraClaims?a.claimMax:null,
        medianSwipeClaimMs:percentile(a,.5),p95SwipeClaimMs:percentile(a,.95),
        claimPercentileMethod:'5 ms upper-bound buckets, capped at 2000 ms; local gesture recognition only',
        cameraDetail:{speedMeasurement:'Effective CSS px/ms using the same 8–80 ms interval bounds as the controller curve',speedBandsCssPxPerMs:{slow:'<0.12',medium:'0.12–<0.45',fast:'0.45–<0.9',flick:'>=0.9'},nearLimitThreshold:0.98,byDirectionAndSpeed:a.cameraDetail,
          saturationRuns:Object.fromEntries(streakKeys.map(k=>[k,streakReport(a.streaks[k])])),
          saturationDurationMethod:'Observed local output held above 0.98 from first qualifying sample until next nonqualifying sample, camera stop or analysis end. Flick runs include only intervals following saturated flick samples; not server-side rotation.'},
        cameraIdleDetail:{...idle,averageResumeMs:resumes?Math.round(idle.totalResumeMs/resumes):null,maxResumeMs:resumes?Math.round(idle.maxResumeMs):null,
          classification:'After the existing idle timer stops output, normal release or a resume later than the configured idle delay is consistent with an intentional pause; a resume within that delay is a possible unwanted stop. Cancel/reset and analysis end are separate. Intent cannot be confirmed.'},
        layoutDetail:{...l,initialOrientation:orientation(l.initial),lastObservedOrientation:orientation(l.lastObserved)},
        controllerDetail:{startConnected:cc.startConnected,endConnected:cc.connected,connectedSeconds:Math.round(cc.connectedMs/1000),
          disconnectedSeconds:Math.round(cc.disconnectedMs/1000),unknownSeconds:Math.round(cc.unknownMs/1000),connections:cc.connects,disconnections:cc.disconnects,causes:cc.causes,
          scope:'Virtual controller enabled time; not proof of server connection or usable foreground time.'},

        maxActivePollGapMs:c.activePolls>1?a.pollMax:null,observations:notes,
        scope:'Local controller observations only; no WoW state, video, chat, credentials, input coordinates, key identities, raw packets, or server acknowledgments.'};
    }
    function clear(){if(session)stop();finished=null;}
    return {start,stop,clear,mark,claim,camera,cameraStop,poll,layoutReset,visualResize,connection,breakPoll(){previousPoll=null;},
      get running(){return !!session;},get token(){return session?.id??null;},get report(){return finished;}};
  }
  const analysis=createGameplayAnalysis(()=>performance.now());
  function analysisViewport(){
    return {width:innerWidth,height:innerHeight,visualWidth:window.visualViewport?.width,visualHeight:window.visualViewport?.height};
  }
  const shouldResetLayout=createLayoutResetGate(analysisViewport());
  const key='cloudtouch-wow-only-v1';
  const defaults = {screenTurnGain:1.55,thumbX:0,thumbY:0,thumbScale:.96,ctUtilities:true,size:1,opacity:.55,axisMode:'snapshot',positions:{},cameraMode:'screen',cameraOrigin:'floating',moveOrigin:'floating',sensitivity:2.2,swipeGain:2.45,swipeStop:50,swipeJitter:.7,deadzone:.06,curve:'linear',moveCurve:'linear',moveTravel:.34,invertX:false,invertY:false,isolateSticks:true,adaptiveCamera:true,lightweight:false,autoRunButton:true,leftHanded:false,fadeControls:false,verticalRatio:.8,wowSwipeThreshold:4,rightOffsetX:0,rightOffsetY:0,rightClickMarker:false,wowMouseSlop:5,wowMoveSize:1,wowJumpSize:1,wowSteerRun:true,wowPrecision:true,wowHorizontalAssist:true,wowInteract:true,wowInteractBinding:"2",thumbDirect:true,zoneLayout:{},thumbKeys:{},thumbOff:{},thumbGuide:false,controlScales:{}};
  const settings={...defaults};
  try{
    const saved=JSON.parse(localStorage.getItem(key)||'null');
    const data=saved||JSON.parse(localStorage.getItem('wow-touch-settings-v7')||'{}');
    for(const k of Object.keys(defaults)){
      if(data[k]!==undefined&&(saved||!['cameraMode','wowSteerRun','thumbScale','thumbGuide'].includes(k)))settings[k]=data[k];
    }
    // Upgrade the previous release defaults, not individually tuned controls.
    if(data.screenTurnGain===1.65)settings.screenTurnGain=defaults.screenTurnGain;
    if(data.swipeGain===2.2)settings.swipeGain=defaults.swipeGain;
    if(data.swipeStop===35)settings.swipeStop=defaults.swipeStop;
    if(data.wowMouseSlop===8)settings.wowMouseSlop=defaults.wowMouseSlop;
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
  let pipOpen=false,pipChanging=false;
  const canControl=()=>!document.hidden&&!nativeSurfaceMode()&&((enabled&&visible&&(!panel||panel.hidden)));

  function latestChangedTouch(ev,id){const ts=ev.changedTouches||[];for(let i=ts.length-1;i>=0;i--)if(ts[i]&&ts[i].identifier===id)return ts[i];return null;}
  const native = typeof navigator.getGamepads === 'function' ? navigator.getGamepads.bind(navigator) : () => [];
  function normalizeLiveAxes(){for(let i=0;i<axes.length;i++)axes[i]=Number.isFinite(axes[i])?Math.max(-1,Math.min(1,axes[i])):0;return axes;}
  const pad = {id:'Xbox 360 Controller (XInput STANDARD GAMEPAD)', mapping:'standard', get index(){return slot;}, get connected(){return enabled;}, get timestamp(){return stamp;}, get axes(){return (edit||document.hidden||nativeSurfaceMode()||(panel&&!panel.hidden))?[0,0,0,0]:settings.axisMode==='live'?normalizeLiveAxes():axes.map(v=>Number.isFinite(v)?Math.max(-1,Math.min(1,v)):0);}, get buttons(){return (edit||document.hidden||nativeSurfaceMode()||(panel&&!panel.hidden))?Array.from({length:17},()=>({pressed:false,touched:false,value:0})):settings.axisMode==='live'?buttons:buttons.map(b=>({...b}));}, vibrationActuator:null, hapticActuators:[]};
  const read = () => {
    let out; try {out = Array.from(native() || []);} catch (_) {out=[];}
    if (!enabled) return out;
    if(analysis.running){
      if(!edit&&canControl())analysis.poll(axes.some(v=>Math.abs(v)>.01));
      else analysis.breakPoll();
    }

    while(out.length<4) out.push(null);
    if (out[slot]) {const free=out.findIndex(x=>!x); slot=free<0?out.length:free;}

    out[slot]=settings.axisMode==='fresh'?{...pad,axes:pad.axes.slice(),buttons:pad.buttons.map(b=>({...b}))}:pad;
    return out;
  };
  try { Object.defineProperty(Navigator.prototype,'getGamepads',{configurable:true,writable:true,value:read}); installed=navigator.getGamepads===read; } catch (_) {}
  if (!installed) try {Object.defineProperty(navigator,'getGamepads',{configurable:true,value:read}); installed=navigator.getGamepads===read;} catch (_) {}
  const change = () => {stamp=performance.now();};
  function btn(i,v){ if(!Number.isInteger(i)||i<0||i>=buttons.length)return;v=Number.isFinite(v)?Math.max(0,Math.min(1,v)):0; if(analysis.running&&v>.5&&!buttons[i].pressed)analysis.mark('padButtonPresses');buttons[i].value=v; buttons[i].pressed=v>.5; buttons[i].touched=v>0; change(); }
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
    if(useButton){useButton.title=on?'Right-click on · tap to turn off':'Toggle right-click for items';useButton.dataset.mode=on?'right':'left';}
  }
  function inventoryTap(t,b){
    const session=useSession,analysisToken=analysis.token;
    analysis.mark('rightAttempts');
    markRightTouch(t.clientX,t.clientY);
    wowRightBridge.begin(t.identifier,t.clientX,t.clientY,b,msg=>{
      if(analysisToken!==null&&analysis.token===analysisToken){
        const outcome={'Click sent':'rightSent','Timed out':'rightTimeouts','Click canceled':'rightCanceled','Release failed':'rightFailed'}[msg];
        if(outcome)analysis.mark(outcome);
      }
      if(session===useSession&&rightMode)feedback(msg);
    });
  }
  function switchPanel(key){
    armUse(false);
    if(openPanel!=='B'&&key==='B')analysis.mark('bagsOpened');
    if(openPanel==='B'&&key!=='B')analysis.mark('bagsClosed');
    openPanel=key;
    // An inventory shortcut must not release a held movement stick or run latch.
    clearScreenGesture();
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
  function reset(reason='manual'){
    const event=typeof reason==='string'?reason:reason?.type;
    if(event==='resize'||event==='orientationchange'){
      const viewport=analysisViewport(),accepted=shouldResetLayout(viewport);
      if(analysis.running)analysis.layoutReset(event,viewport,active.size>0||keyOwners.size>0||axes.some(v=>Math.abs(v)>.01)||buttons.some(b=>b.pressed),pipOpen||pipChanging,!accepted);
      if(!accepted)return;
    }
    if(analysis.running){
      analysis.breakPoll();
      if(['blur','hidden','pagehide','bfcache-restore'].includes(event))analysis.mark('focusResets');
    }
    // Keep the explicit run latch through interaction handoffs. A hidden
    // document still reports neutral axes; closing/disconnecting the game
    // always cancels the run rather than leaving a held movement input.
    const keepRun=autoRunning&&settings.autoRunButton&&(
      ['pip','right-toggle','resize','orientationchange'].includes(event)||
      (['blur','hidden'].includes(event)&&(pipOpen||pipChanging)));
    const wasRight=rightMode;
    armUse(false);closeUtilities();cancelZoneDrag();
    if(openPanel&&['settings','disconnect','manual'].includes(event))switchPanel('');
    for(const up of [...keyOwners.values()])up();
    for(const i of pendingDigitalReleases.keys())cancelDigitalRelease(i);
    wowRightBridge.cancel();clearWowGuard();clearScreenGesture();
    stopAuto();for(const release of active.values())release();active.clear();stickTouches.clear();
    axes.fill(0);for(let i=0;i<17;i++)btn(i,0);change();
    if(keepRun)startAuto();
    if(wasRight&&hud)layout();
  }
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
    if(!canControl()||edit||!settings.autoRunButton)return;
    analysis.mark('autoToggles');
    const run=!autoRunning;
    for(const end of [...active.values()])if(end.isMove)end(false);
    if(run)startAuto();else stopAuto();
  }
  function announce(type){try {window.dispatchEvent(new GamepadEvent(type,{gamepad:pad}));} catch (_) {const e=new Event(type); Object.defineProperty(e,'gamepad',{value:pad}); window.dispatchEvent(e);} }
  function toggle(on,cause='manual'){ if (!installed || enabled===on) return; reset(on?'connect':'disconnect'); enabled=on;analysis.connection(on,cause); if(on){let real=[];try{real=Array.from(native()||[]);}catch(_){} slot=real.findIndex(x=>!x);if(slot<0)slot=real.length;} announce(on?'gamepadconnected':'gamepaddisconnected'); update(); }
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
  const cameraSetup='/run SetCVar("GamePadCursorAutoEnable",0);SetCVar("GamePadCursorAutoDisableSticks",2)';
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
    if(!target||(key!=='Escape'&&(input||target.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)))||!window.KeyboardEvent||keyOwners.has(key)){analysis.mark('keyBlocked');return ()=>{};}
    let timer;
    const up=()=>{if(keyOwners.get(key)!==up)return;clearTimeout(timer);keyOwners.delete(key);emitKey(target,key,'keyup');};
    keyOwners.set(key,up);emitKey(target,key,'keydown');analysis.mark('keySent');
    return (pulse,ms=85)=>{if(pulse)timer=setTimeout(up,ms);else up();};
  }
  function escapePress(){
    // Each accepted tap sends one complete pulse independent of touch release.
    keyOwners.get('Escape')?.();
    if(openPanel||rightMode)switchPanel('');
    closeUtilities();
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
    runPause:'<path d="M9 5v14M15 5v14"/>',
    gear:'<path d="M10 3h4l1 3 3 1 3 3v4l-3 1-1 3-3 3h-4l-1-3-3-1-3-3v-4l3-1 1-3z"/><circle cx="12" cy="12" r="3"/>',
    eye:'<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    hidden:'<path d="m3 3 18 18M3 12s3-5 7-6m5 0c4 1 7 6 7 6s-2 3-5 5M7 17c-3-2-5-5-5-5"/>',
    power:'<path d="M12 2v10M6 5a9 9 0 1 0 12 0"/>',
    close:'<path d="m6 6 12 12M18 6 6 18"/>',
    edit:'<path d="M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3"/>',
    reset:'<path d="M3 10a9 9 0 1 1 2 8M3 4v6h6"/>',
    check:'<path d="m5 12 5 5L20 7"/>',
    interact:'<path d="M4 12h16M12 4v16M8 8l4-4 4 4M8 16l4 4 4-4"/><circle cx="12" cy="12" r="3" fill="currentColor"/>',
    mouseright:'<rect x="5" y="2" width="14" height="20" rx="6"/><path d="M12 2v8M5 10h14"/><path d="M18 9V7q0-4-5-4v6Z" fill="currentColor"/>',
    ctWing:'<path d="M2 21C7 17 5 11 12 8Q20 5 22 3Q22 10 15 11Q19 11 20 10Q19 15 13 15L17 15Q14 20 9 19Q6 18 2 21Z"/>',
    ctSpark:'<path d="M7 3H6Q3 3 3 6V7M17 3H18Q21 3 21 6V7M21 17V18Q21 21 18 21H17M7 21H6Q3 21 3 18V17M12 6Q13.5 10.5 17 12Q13.5 13.5 12 18Q10.5 13.5 7 12Q10.5 10.5 12 6Z"/>',
    compass:'<path d="M12 2l2 7 8 3-8 2-2 8-2-8-8-2 8-3z"/>',
    grid:'<path d="M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z"/>',
    up:'<path d="m5 15 7-7 7 7"/>',
    down:'<path d="m5 9 7 7 7-7"/>'
  };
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
  const stickRoutes=new Map(),stickTouches=new Map();
  const captureTypes=['touchstart','touchmove','touchend','touchcancel'];
  function stickRoute(ev){
    for(const el of ev.composedPath()) if(stickRoutes.has(el)) return stickRoutes.get(el);
    return null;
  }
  function stickTarget(t){for(const [el,route] of stickRoutes)if(t.target===el||el.contains?.(t.target))return route;return null;}
  for(const type of captureTypes) window.addEventListener(type,ev=>{
    if(!settings.isolateSticks||(!canControl()&&!edit))return;
    const changed=Array.from(ev.changedTouches||[]),pathRoute=stickRoute(ev);
    if(type==='touchstart'){
      // Safari's current touch list is authoritative: discard missing releases.
      const surviving=new Set(Array.from(ev.touches||[],t=>t.identifier));
      const fresh=new Set(changed.map(t=>t.identifier));
      for(const [id,route] of stickTouches)if(!surviving.has(id)||fresh.has(id)){
        route.touch({type:'touchcancel',changedTouches:[{identifier:id}],cancelable:false,stopPropagation:()=>{}});
        stickTouches.delete(id);
      }
      for(const t of changed){
        stickTouches.delete(t.identifier);
        const route=stickTarget(t)||(changed.length===1?pathRoute:null);
        if(route)stickTouches.set(t.identifier,route);
      }
    }
    const groups=new Map();
    for(const t of changed){
      const route=stickTouches.get(t.identifier);
      if(route){if(!groups.has(route))groups.set(route,[]);groups.get(route).push(t);}
    }
    if(!groups.size)return;
    const all=[...groups.values()].reduce((n,g)=>n+g.length,0)===changed.length;
    for(const [route,touches] of groups){
      route.touch({type,changedTouches:touches,touches:ev.touches,timeStamp:ev.timeStamp,
        cancelable:all&&ev.cancelable,preventDefault:()=>ev.preventDefault(),stopPropagation:()=>{}});
    }
    if(type==='touchend'||type==='touchcancel')for(const t of changed)stickTouches.delete(t.identifier);
    if(all){if(ev.cancelable)ev.preventDefault();ev.stopImmediatePropagation();}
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
  function clearScreenGesture(){if(screenGesture||pointerGesture)stopScreen('reset');clearTimeout(screenTimer);screenTimer=null;screenTouches.clear();screenPointers.clear();nativeWowTouches.clear();nativeWowPointers.clear();screenGesture=null;pointerGesture=null; suppressClick=null;axes[2]=axes[3]=0;change();}
  function screenActive(){return !rightMode&&!nativeSurfaceMode()&&enabled&&visible&&!edit&&settings.cameraMode==='screen'&&panel&&panel.hidden&&!document.hidden;}
  function streamBounds(){let best=null,area=0;for(const el of document.querySelectorAll('video,canvas')){const r=el.getBoundingClientRect();const w=Math.min(innerWidth,r.right)-Math.max(0,r.left),h=Math.min(innerHeight,r.bottom)-Math.max(0,r.top);if(w<innerWidth*.45||h<innerHeight*.35||w*h<=area)continue;const s=getComputedStyle(el);if(s.display==='none'||s.visibility==='hidden')continue;area=w*h;best=r;}return best;}
  const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
  const wowNum=(k,f,lo,hi)=>clamp(Number.isFinite(Number(settings[k]))?Number(settings[k]):f,lo,hi);
  const swipeThreshold=()=>wowNum('wowSwipeThreshold',10,4,24);
  const interactIndex=()=>[1,2,3,4,5,10,11,12,13,14,15].includes(Number(settings.wowInteractBinding))?Number(settings.wowInteractBinding):2;
  // Faster intentional drags claim earlier; gentle movement retains the configured threshold.
  function claimThreshold(distance,elapsed){const base=swipeThreshold();return settings.wowPrecision?Math.max(wowNum('wowMouseSlop',5,4,16),base*(distance/Math.max(8,elapsed)>.18?.65:1)):base;}
  // Independent, monotonic speed curves with a soft middle range and full
  // endpoint. Vertical reaches full output slightly sooner for short swipes.
  // Preserve the saved gain controls and the nonadaptive/joystick paths.
  function adaptiveScreenAxis(speed,vertical,gain){
    const full=vertical?.78:.90,shape=vertical?2.95:3.3;
    const t=clamp(speed*gain/full,0,1);
    if(t===1)return 1;
    const k=clamp((t-.25)/.75,0,1),smooth=k*k*(3-2*k);
    return (.76*Math.tanh(shape*t)+.24*smooth)/(.76*Math.tanh(shape)+.24);
  }
  function precisionVector(dx,dy,dt){const mag=Math.hypot(dx,dy);if(!mag)return [0,0];const time=clamp(dt,8,80),gain=wowNum('swipeGain',3.5,.4,4);let x,y;
    if(settings.adaptiveCamera&&settings.cameraMode==='screen'){
      const scaled=gain/2.45*wowNum('screenTurnGain',1.55,1,2.5)/1.55;
      x=Math.sign(dx)*adaptiveScreenAxis(Math.abs(dx)/time,false,scaled);
      y=Math.sign(dy)*adaptiveScreenAxis(Math.abs(dy)/time,true,scaled);
    }else{
      const speed=mag/time,input=speed*gain*(settings.adaptiveCamera?(.75+.65*Math.min(1,speed/1.2)):1);
      const strength=Math.min(1,Math.tanh(input*1.15));x=dx/mag*strength;y=dy/mag*strength;
    }
    if(settings.wowHorizontalAssist&&Math.abs(dx)>2.5*Math.abs(dy))y*=.45+.55*Math.min(1,Math.abs(dy/dx)*2.5);return [x*(settings.invertX?-1:1),y*(settings.invertY?-1:1)];}
  function wowCamera(x,y){return isWoW()?[clamp(x,-1,1),clamp(y*wowNum('verticalRatio',.8,.25,1.5),-1,1)]:[x,y];}
  let hitBounds=null,hitAt=-Infinity;function hitStream(){const now=performance.now();if(now-hitAt>80){hitBounds=streamBounds();hitAt=now;}return hitBounds;}
  window.addEventListener('resize',()=>{hitAt=-Infinity;});window.visualViewport?.addEventListener('resize',()=>{hitAt=-Infinity;if(analysis.running)analysis.visualResize(analysisViewport());});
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
  // Streamed inventory cannot be queried as DOM. Protect its conservative
  // right-side footprint only while the explicit bag shortcut is active.
  function bagSurface(r,x,y){return itemContext()&&x>=r.left+r.width*.57&&y>=r.top+r.height*.30;}
  function gamePoint(ev,x,y,t=null){
    if(!screenActive())return false;
    const path=ev.composedPath(),target=t?.target;
    if(t&&(stickTouches.has(t.identifier)||ownedButtonTouches.has(t.identifier)))return false;
    if(target===root||target?.getRootNode?.()===hud?.getRootNode?.()&&target?.getRootNode?.()?.host===root)return false;
    if((!target||target===ev.target)&&path.includes(root))return false;
    const interactive=el=>el instanceof Element&&el.matches?.('button,a,input,textarea,select,[contenteditable=true],[role=button],[role=dialog]');
    if((target?(interactive(target)||!!target.closest?.('button,a,input,textarea,select,[contenteditable=true],[role=button],[role=dialog]')):path.some(interactive)))return false;
    const r=hitStream();
    return !!r&&x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom&&!bagSurface(r,x,y);
  }
  // WoW uses the original native game-surface touch lifecycle.
  function screenAxis(x,y){
    const gain=wowNum('screenTurnGain',1.55,1,2.5);
    cameraAxis(x*gain,y*gain,true);
  }
  function cameraAxis(x,y,screen=false){x=Number.isFinite(x)?clamp(x,-1,1):0;y=Number.isFinite(y)?clamp(y,-1,1):0;if(!screen)[x,y]=wowCamera(x,y);if(axes[2]===x&&axes[3]===y)return;axes[2]=x;axes[3]=y;change();}
  function stopScreen(reason='end'){
    if(analysis.running){
      const g=screenGesture?.claimed?screenGesture:pointerGesture?.claimed?pointerGesture:null;
      analysis.cameraStop(reason,!!g,g?screenDeadline-g.lastMotionAt:undefined);
      if(g&&['lost touch','new primary','multitouch','stale fallback','cancel','pointercancel','lostpointercapture'].includes(reason))analysis.mark('cameraInterrupted');
    }
    clearTimeout(screenTimer);screenTimer=null;cameraAxis(0,0);
  }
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
      if(first){g.claimed=true;analysis.claim(elapsed,g===pointerGesture);}
      const sx=first?x-g.startX:dx,sy=first?y-g.startY:dy,dt=first?elapsed:now-g.at;
      const [ax,ay]=precisionVector(sx,sy,dt);
      if(settings.adaptiveCamera)cameraAxis(ax,ay,true);else screenAxis(ax,ay);
      if(analysis.running)analysis.camera(Math.abs(axes[0])+Math.abs(axes[1])>.01,itemContext(),Math.max(Math.abs(axes[2]),Math.abs(axes[3]))>.98,sx,sy,dt,axes[2],axes[3]);g.x=x;g.y=y;g.at=now;g.lastMotionAt=now;wake();armScreenStop(wowNum('swipeStop',50,25,100));return true;
    }
    const sampleX=g.claimed?dx:x-g.startX,sampleY=g.claimed?dy:y-g.startY,sampleTime=g.claimed?now-g.at:now-g.startedAt;
if(!g.claimed){if(Math.hypot(x-g.startX,y-g.startY)<swipeThreshold())return false;g.claimed=true;analysis.claim(now-g.startedAt,g===pointerGesture);g.x=x;g.y=y;g.at=now; // use initial direction, not a jump from the joystick center
      const d=Math.hypot(x-g.startX,y-g.startY);const v=Math.min(.85,d/24*settings.swipeGain);screenAxis((x-g.startX)/d*v*(settings.invertX?-1:1),(y-g.startY)/d*v*(settings.invertY?-1:1));
    }else if(mag>=Math.max(.7,Number(settings.swipeJitter)||.7)){const dt=Math.max(8,Math.min(80,now-g.at)),speed=mag/dt;const strength=Math.min(1,speed*settings.swipeGain*(settings.adaptiveCamera?(.75+.65*Math.min(1,speed/1.2)):1));screenAxis(dx/mag*strength*(settings.invertX?-1:1),dy/mag*strength*(settings.invertY?-1:1));g.x=x;g.y=y;g.at=now;}else return true;
    if(analysis.running)analysis.camera(Math.abs(axes[0])+Math.abs(axes[1])>.01,itemContext(),Math.max(Math.abs(axes[2]),Math.abs(axes[3]))>.98,sampleX,sampleY,sampleTime,axes[2],axes[3]);wake();g.lastMotionAt=now;armScreenStop(wowNum('swipeStop',35,25,100));return true;}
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
    for(const [id,p] of screenPointers)if(p[3]!=null&&stale(p[3]))screenPointers.delete(id);
    if(screenGesture&&stale(screenGesture.id)){stopScreen('lost touch');screenGesture=null;}
  }
  window.addEventListener('touchstart',ev=>{
    reconcileScreenTouches(ev);
    if(pointerGesture){if(pointerGesture.claimed)stopScreen('touch takes over');pointerGesture=null;}
    if(!ev.composedPath().includes(root))clearWowGuard();
    if(nativeSurfaceMode()||!screenActive()){screenPointers.clear();return;}
    const ts=Array.from(ev.changedTouches||[]);
    for(const t of ts){
      if(stickTouches.has(t.identifier)||ownedButtonTouches.has(t.identifier))continue;
      if(screenGesture||!gamePoint(ev,t.clientX,t.clientY,t)){if(!ev.composedPath().includes(root))nativeWowTouch(t);continue;}
      screenTouches.set(t.identifier,true);
      if(screenTouches.size===1&&!screenGesture){screenGesture=newScreenGesture(t.identifier,t.clientX,t.clientY);}
      else{stopScreen('multitouch');screenGesture=null;}
    }
    // Safari may emit pointerdown before touchstart, but omit pointerup after a
    // native tap/loot. Bind that pointer to the authoritative touch identifier.
    const g=screenGesture,now=performance.now();
    for(const [id,p] of screenPointers){
      if(p[3]!=null)continue;
      if(g&&now-p[2]<100&&Math.hypot(p[0]-g.startX,p[1]-g.startY)<3)p[3]=g.id;
      else screenPointers.delete(id);
    }
    if(ts.length)suppressClick=null;
  },{capture:true,passive:false});
  window.addEventListener('touchmove',ev=>{
    if(nativeSurfaceMode())return;
    reconcileScreenTouches(ev);
    const ts=Array.from(ev.changedTouches||[]);
    for(const t of ts)if(nativeWowTouches.has(t.identifier))nativeWowTouches.set(t.identifier,{x:t.clientX,y:t.clientY});
    if(!screenGesture&&screenActive()){
      const t=ts.find(t=>!nativeWowTouches.has(t.identifier)&&!stickTouches.has(t.identifier)&&gamePoint(ev,t.clientX,t.clientY,t));
      if(t){analysis.mark('cameraRecoveries');screenTouches.clear();screenTouches.set(t.identifier,true);screenGesture=newScreenGesture(t.identifier,t.clientX,t.clientY);}
    }
    let claimed=false;
    if(screenActive()&&screenGesture&&screenTouches.size===1){const g=screenGesture,t=ts.find(t=>t.identifier===g.id);if(t)claimed=screenMove(g,t.clientX,t.clientY);}
    if(claimed&&ts.length===1){if(ev.cancelable)ev.preventDefault();if(settings.isolateSticks)ev.stopImmediatePropagation();}
  },{capture:true,passive:false});
  for(const type of ['touchend','touchcancel'])window.addEventListener(type,ev=>{
    if(nativeSurfaceMode())return;
    for(const t of Array.from(ev.changedTouches||[])){
      if(nativeWowTouches.delete(t.identifier))noteNativeWow(t.clientX,t.clientY);
      screenTouches.delete(t.identifier);
      for(const [id,p] of screenPointers)if(p[3]===t.identifier)screenPointers.delete(id);
      if(screenGesture?.id!==t.identifier)continue;
      if(screenGesture.claimed&&type==='touchend')suppressClick={x:t.clientX,y:t.clientY,until:performance.now()+350};
      stopScreen(type==='touchcancel'?'cancel':'end');screenGesture=null;
    }
    reconcileScreenTouches(ev);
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
      // A fresh pointer can recover an abandoned fallback. Do not clear a
      // moving pointer or a live touch (including a simultaneous held stick).
      if(!g&&screenPointers.size&&(!pointerGesture||now-(pointerGesture.lastMotionAt??pointerGesture.startedAt)>100)){
        analysis.mark('cameraRecoveries');stopScreen('stale fallback');screenPointers.clear();pointerGesture=null;
      }
      screenPointers.set(ev.pointerId,[ev.clientX,ev.clientY,now,paired?g.id:null]);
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
  for(const type of ['pointerup','pointercancel','lostpointercapture'])window.addEventListener(type,ev=>{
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

      const mag=Math.hypot(dx,dy), unitX=mag?dx/mag:0,unitY=mag?dy/mag:0;
      const dead=Math.max(.01,Math.min(.3,Number(settings.deadzone)||.06));
      const normalized=Math.max(0,(Math.min(1,mag)-dead)/(1-dead));
      const gain=camera?settings.sensitivity:1;
      const strength=Math.min(1,curve(normalized,camera?settings.curve:settings.moveCurve)*gain);
      let ax=unitX*strength*(camera&&settings.invertX?-1:1);
      const ay=unitY*strength*(camera&&settings.invertY?-1:1);
      if(id==='move'&&autoRunning&&settings.wowSteerRun&&dy<=.3){
        ax=clamp(ax,-.85,.85);setAxis(ax,-Math.sqrt(Math.max(0,1-ax*ax)));
      }else setAxis(ax,ay);
      const visual=Math.min(1,mag)*visualRadius;
      if(!settings.lightweight)knob.style.transform=`translate3d(${unitX*visual}px,${unitY*visual}px,0)`;
    }
    function start(k,x,y){
      if(current!==null||(!canControl()&&!edit))return false;wake();
      const r=e.getBoundingClientRect();if(!r.width||!r.height)return false;
      const floating=!edit&&(camera?settings.cameraOrigin==='floating'||settings.cameraMode==='swipe':settings.moveOrigin==='floating');
      originX=floating?x:r.left+r.width/2;originY=floating?y:r.top+r.height/2;
      radius=Math.max(1,Math.min(r.width,r.height)*(camera?.29:wowNum('moveTravel',.34,.22,.55)));visualRadius=r.width*.28;
      if(id==='move'){if(!edit)analysis.mark('movementStarts');e.classList?.add('moving');}
      current=k;active.set(k,end);lastX=x;lastY=y;lastAt=performance.now();
      if(camera&&settings.cameraMode==='swipe'&&!edit){setAxis(0,0);}else move(x,y);return true;
    }
    function end(normal=false){if(current===null)return;
      if(id==='move'){if(!edit&&!normal)analysis.mark('movementCancels');e.classList?.remove('moving');}
      active.delete(current);current=null;clearTimeout(swipeTimer);swipeTimer=null;
      // A tap, drag, or cancel cannot change the button-owned run latch.
      if(id==='move'&&autoRunning&&!edit)setAxis(0,-1);else setAxis(0,0);
      knob.style.transition='';knob.style.transform='';if(edit)save();
    }
    end.isMove=!camera;
    const consume=ev=>{if(ev.cancelable)ev.preventDefault();ev.stopPropagation();};
    const matching=ev=>typeof current==='string'&&current.startsWith('touch:')?latestChangedTouch(ev,Number(current.slice(6))):null;
    function touch(ev){
      if(settings.isolateSticks&&ev.composedPath)return;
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
    const parts=["!EUI_TJvxZPnou0FrzhBJTblEkKg2KjFalXBB39LocBHTMkK8Ajxcjt(VxDLmeJXKTPTS72z7tiFS4O7xhPR1Jxj7J(ePusfCEVHxj9rQ1fe9plQym4XuSc)4vs3(iHEEL0uI887tyvPK04RKHiCAQGl1ZWZfDoJrKljLKF)YttuAkhHlHx56IK)vfUKCzIEU6)MBiQssgXOp8aUm9o1AgzSgnaqpJHLsAYwWq0sHggw97YfRoLXgd21Cl19r3GPW6ygt445mJHPxY5vkLG)oAQkNh6P9nxVASli0SCvnyVAWPApHYZ4(AWbiE1sJXYDHj1hEEMyLKB(lUirjLWvyWhLUoOC9Zpi0amdHzLIvVHwsmXaigkwXTReU8TujDoLrvRHGhBfET0yz2Hxqttj8wU95wVcq9Fg9uwroM7A9Regn5JX5LIQS8XMSLLpiInY4EYXgdpxNaVISEoLBIsbOpAFyS26VJ(aX6VAtfM4n4Ksrm5EvSbkruXvppXbdnMzIqWahC7l8cg2i(FxowxpPNgTmHrSrbrz6wVYAfwO4CTxWjsjugMtHyMJoNMEgU4AYcL1dSppdYGaWaKOsnzXmmpJCMGPte8mlNPujScXA7trlmLD(Om8ssbovhNj6IgBOkrSCowbqnI0BGHiyd4WTYGB3PcrVEnEX2sLievpNjGZb2(OjXXtUz2L)6fXgtxcbNr7hoAGBcP9TH6gWgxfKwOsUZVmWycOmyypZW5WqFZqSEy)HpzyWgNnsmddJbtCEwdh0dTqus0UIo8mkBC96kwnfNPJSNwQlTHsjppurdK3Ltze9uEo2zlkGINDn1OWTMA9qWuJcmgONTgBYIfsI698tch2g8p4Mz6J0MN3lR5d87qZBbBR5DBj63vZ7(tn)MjgDinFV)FP5pGK3TLKVpkEY0RpF8pv7FjQ9Oou7d2Q279YQ9EHDO2TGTv7d2vS7F0e7AaDH6hel(GTU6hurF)di6TDa8JSOp(vj69)PO)FWJ4dqVFQTV(a0kJe3Z3zi8jh5wXT3M23)wpGDp1(ftMD5Fo524tVg2OqPDqB9EGjtdHQR1Hp47q0lp84m8Q3IzvKATNjyskt0CAlgnuWeQZ0i6kKEOIeLP6y3x88Q4506vZis1MShq)BOFIcfBJnshabYd2SPhesgLnPaNOJi8qt)4owWDZuorBZuUBtuUUq4psNs0t9grQruxjvILgNZoCxE8FMhBdwgIcch(0MDV9FCVesChzVaehkm3BRU492tBdXbhlIdpwe3)yr8GJfXrhbIdaIDDocmhHUtH5jKoUuGVlBw0SRdZosT76Wc2URJG9BZO7ZsELDF4HQkoCJaDCU)b6KODldn6qQ3WUpq8LB6)foSVJwdo0jLF7hjEWZA)AoPSJ(L6QZOiyLdrtjQVGQWMv3TvcFjfH2lCPvrOfSDryhxMv3xCX)zkctlXzaD1h2wqyS5cXhnqpbt4gQoxCuIYhOZWwBbzs0JWz)BBcZifVy7srFp6wcop3nQ5L3(gScdxZ72gpMkKutnrRBNnaviOCLEjp78BJpFgK7kjSPgW9UBm098t88TDpUMh5SZL(86PkYPMjpxND(IYxKQWAMSK0ZVMdFN29NA5OrJ)niP5NdaS4vZYjU9DgU3XvVc75eV(H7yrn2V5vrtWghZ1XZSJPl63QiveTDPQK)DSna8VMXAGLAx0ZT)W2fNFvXkppTh(KP6t38mUurXSlxwikv2IFTCGy()17x)0Nb", "!EUI_TFvx3Pnoq0)k9pq3dyaBq8eHcBZssjBI7x7l9iSvaDISKxj5eiC4)(oZiJXHTTp0T75SpSpH0yjnZCNRUJy)cxc7rH1jnADVXlC9z(DLc4N7RukCAo3Z3VW1nHzG1zL5c3STzQQCrE6cxmJNNB0oCfJyZukHRqyfV)Y3aB7cUf)WiMwS1dtUmx3LCXk8dWxIyYJM08cHRBF2uLPk)vPMQSnV6t3aNAxMXkfAp3dHORl7dGTomLqV2V5AdenXSSkN3uGbtWSUF)XOB9BKzpOfoNoQFNX0(CYNL610(6Z4vEdUU7nA)DzCyZD7HRBaStrHypoY53PqFuaBXQP4jmCQrzSyAZS6o)s3b45ZwJdJPHRWHj0qomCq04dhOq4rPtUsQK(DWXRfaOUWnK54pkYVX4iNwAKApuysxEZvZMNIF3ku3CU1UST6ErKl2PFD3KoJpqbib3kt2d1aoy6EPs12umBfo78Qav7hW2wAfLyGWvY1AyXtN9U0z3sXPW7beeJZ(esaBFBjLyEWTZn2cUhtbfxQpuNYBawZfglaBPKPOETPk3kCMkBMOMUKWkTYcUDhnwO5RuevBa7jzouC7M0NsGnc56nEDuDLTL3hcmcyW2YsmIXpCN8zO4oGyfvAmZFju3odBq6y2flttxEDaOF9O(1iD3oeqpcUAyFifzkZjaLBVy9TqPUZWXnZ)vC(OtZVazfNMobMcN7bmtZ4o8sY3iRJge9ISgNLamRSng7N0DAn7Zavi6FuQ25yIoAW3nrjaTvIsm)2jAYlZuQW1ThZvkuQ0ZklEjWgcgQbK1cTWYv7BNOHQqRunku)ptLOd7TlV9Y)y57sNC1HaSXv(nTX25bQP7jGnNI((mG)75Z(9g3Ipgh3UYeYg3gZt3vIW2pfkxsYp7cbDZCq7RHxWPB1dHLTUwnmGS4CLjuSc6O9BSvYZa8J6CaGjyfKfRk0o4ssZcFJ0bQb7QfDxdTqixdFzcHOtnwOqp)OVMaQYOVMFCvt5(uPxjcKdYvXbxvPHR8A)PpefHF4TGCZSIs)oyNI1iXWLE8WUdkm)wL(HPaENEGcXwyWVBUAFqVS0DIGgfsfWgU7Rma4C9DZBB7JgRk)67cEjVY(rUvFA)jH9xB)ZlV)EqffO5OorxqSYuSI7NOew)SAU5cxpGAkYmAOIV7oGw7MSALv8OeYOR4Rekh18f05CMxWCXWce01opqxfl1QDHa1aJ(4gHgWMCHEovUco(4A6XQCIPkUZrT2Wya40BbVmF(SoJMGob1sRSceHSqD)lAuWvr9jjgtNFz44qFJYnC9O6MPwUurh36S8VYvqu4BQ0MPeV8JuNI42LNPgJk38K(AUMVMUXcWDwEbiBcxUK0DF6bhz1l8hu4lUtqbQYt9P)XoKOqh)K6a0DM(cuLO2Ik5ZpZTOLtVlQh7bXU2PrZlKgXMEYwcUHuSL9lwABUWqMeirenSxmPIPRkU18KJUCNasXNUapSwHl1GEZOfePaCXh(kVybUcIAChJgKSNs3CqRPGvVSCEJHfIDRKAmGI60eQ4EAkBaxgKVPtokiuD6UaKN0JhqPUHHgFbdOw3WETmGIDd73YaP2vlorgc3ihJy8QtAN4KgHtCsJQjobpKbdjDDcn3WlPNDsC2dn1Rg(st1kH9(JwovRATSVvLk6)Ru)RwPGobvGiCtDAa7IW8tvPML8nQrrD(VqnQnEhp4m8oo5m8oE0z49Wb)ma8K6)AtF4plHivD45s)BbmPOpSTI(KklhX(BffWce1QK5HxmSNag7Xpn7RwhIhFQ9tOkSTUb7RJgfks7o2Xn8a0O2OQJooYa(hiE5Fyik8aiYz1L2bHti04DI3ZZ2mNEAg0KlNyrT153tp7co9kFA4)M90giVtn4Jg2tyVPuO)Yt47hWvecfSr9EIVyG)jQ1DT05aNh6AlNuupV(9lwXFwjCqF8Pk4)7g6BcBfE9PxYvxwuASK3H7bk8nYq4DVXIeVd)f", "!EUI_nF13ZjUnq4)IAhSnyaNNceGKj5UKcoxMPVjSfy1iKOsIJWDt(FV7UYw2WDDMR5P(eOpjT)8B3v(73BhM9vUXk0kvYv3B7N5oTNd)S5GuIllzo23V3gnmtdNZik52zVvipuYlZV3MMXkl1klCI4OSzsj3UJB4pF3sMOCUHTJJBf1lBd()xeLUk1GyqprrEOB5ITvov0qpwbxkxTNviuBv0XIZ2A0h23G1hXg4XwQp2aN4VnbVWOp6QSJZwE3IBZV5Xx(mzahucx9w9ZQrtAUHOCL4BCs6JYSAJ7t6smiS8XhMHqkWsPtef5nG9mJ708wFkkjf3iTZg1EwmzYd9BSQsF8LkUALwQN3EEeoNz2YDweDKh9jWommHBL7KengLwXHD7739zLux86tAm(c2JwOCqQm)XNEy28C0MnC5txIgL9MkHIRzNu)w8Gbx9(9qK6WhvwrJsptyVtbNo0GPvm33rAuH)pdZ4k2AjXDGKYxfwXAHu4oHmj5r2jlLZXtdMJWb0YpU)b)7Dk2Bbw7AM5lTABqMId0z0GwV9A5(kMQ3Vhht5)nALZNSRzBIsjFoRKply6JilepeYUZoQs6tNndycXrKwtcx7gUKDQMhKgqx5mC1wG6K07k648sHBI(TgAZORcrI5xAq1h9c8OmhBDlwKhtFWjfkorOh2SI2b)ttbeE4eiuSecdrdQxSaxKwVycUyONldBzyLcUYvhsMtEql8ncdeJ(YSL53n96hiBUDZPa53qXntJ2Gs3gDfLT2RP3PkbWLMWkEfRtvL)I3e)lMp71VviyCHU(1foXx5bHmoniKXTcz8GAH4ZLyzQIlNOnLCZ5gXO4W9hLeU)Ogn35EpIHA3jvVAEGsXn)NKyWTsRfo)nhxvoz7eELqvMZwJDpI7)tIzx40jddQOFuqf9BvrKVYj(Si3VUfo(kFJagPwWW8(58oGpRaaKb6n5laj9ru20SIdwNEhCQE)0t9RBvPusbetNKsELO4vf3AB7VMK50m7hV9t6GM(pyueBjgN0TL4ng2wTAPOeQ7USJyCwf0Q6o1u9U1mxtpYTAtZmaOlMf7yBRWHFC)T67xYl0QYxqMGVPhnRrGrQTRoadxMJEYr)4Qr98DhSOmAMbh77UyF9KHSUA8ruhGTS9Q6b3qpjqCRq218FW9(JdCRl3a8poLBIZ(7Zrco88)9raqHZpg(hHbAAO(zX)UWyc43I7fMae1dt5PzvnVYazdDB579ziLlCqB5qVZeFFo96)ItuUZ3zCnN88bMFyZdJOK88pLioTop4b)e7TB7A94mbAd8XmpVFENJUQWOLsKImiRstJ3aUrfNH1EN7BPzhS8jsX3(gZusKlVGa0PsM1kkcGJQL(FcLhNlL))nWakU9Ul(IkYrO769n)opB5xxuasDoYe8ylB6(3aS4sGjndfs9uLWnQxV4I1HZhnUt4RRUdzDCJLH(xDrxeAL1fDsORwevJNR3)GVpkun58laMjWbwZL6JuGg7w2v5diKGw9ldQZVmONX0Y6kgpdeYUu7tIlqyqRPTt1gyM2siPDWcOuRVZ(OGpdplEVK5OpkaYvo6nV3cSBjYWpVOKsysx1eMPPai1xSQAedP(epyb0ZoxSR2MAQRr0ocyyDbeG(5Wt6t8GySCkSXDqBuFN31T(yKNh7n4F6u7oVJODK64K63c2iCYc9D6DW47vsT7b(ghgYH3JkPkZUB4vokBiCrh5gXMnIIds3jYaY9TSDq3vOJD7luXbaiy9d8wvWK4Bch4ZvWOo)3B4d5dt9Uxagn15WhaMtzqVxVaitD88CIB3UvilwFNoor708A3ejgXDjgF6KdgetbNlhj6hU9ytNyBTddy3CqTLRvyImpKbNP47obz88q9X1q86nU1xFq3JZGpcmh55wkSazVRAgQMJvVTIJmPAXnIqEsEWMxz4CAl)hXfWpQ9OV7Z64hQjyY72Th(uUCAsuHe7ObU4gTb)cK3)ha", "!EUI_TJ12Yjooq0FL9hiB5ByBepfcWmPYMqQGNk1(OWwaQwHTljXKWKI)9T1fFnWmHm7LQ2npLql1T6(OZrTKF5gre6ReUGwKN7p6grasUVKa)z1ogt9ZmSe)Ync3iubmponJiM(CkBxgjl5gricNLvKlGz45IMYyeXwcN8LR)sovoJJ3sudnevwiOsQzIdqRks3z(VYcAUeIYvtVlz6d3iIrCc7ERXXZtsMFlS2ONZVWBq0i1)Up3nYz0b1slX81e55fNHbvrXxhfxpBy(5cwyOky(OYZneTQlpVbM6QKH3t4NzCosHPH5RWc5sm)9J2b(6W5OQTF2G55eOdMVTgFFXRfS7zdNz37DfU6Onud)bOLfI2KZyuY87F46p95KobPTzDwf46yd0f6DsvInaTtqUIHfcA6c5EgzgymuzCmJ(TVH5z1wdSqYL744XyUkdIr00I8f0VraUXiTNzWOkDuc5zPEaxD27JesC6F0yvp9iujE50mQ82ImYccXizJrInfpPMAsNqEFLeTnMTC3QvcyKw4rKQW)TPZ6ch(kRgKikUghuicScebDDEIHfLrosmFRySNBqtSh0p4biGVll2ogwane(I60nsoEjZw59WtxTbX9e(dfpLRmfH2IFg(Hi3DKYb4xjfsmZoyjCAhnFT(KsOw4fpTOeNQSy3gwdMMq5KunsoavL8r6v6roUSz0a0K5pE3zTHCUmapDOVKXuqIyM6KyneSbdNXhIsP8ugrxkll4zeUXvDPAmCzUZVghzcv1kVqLTA4UYYvfSc(dWuhgo61d8PtnWy1aQDXHMKVkW2APU(H9jJGTcnDntO3Y226NoQ16fSQ8uoh71YGYVy)wguUehyc0gSyIn)NPbnrbxElrUPit9RPpxsnJAQbyWMn7q0Df8TyOLQhIMPX4auUQ)im1hXqJ1c(VuYlsf62ifNz7XgHHMz3wweHwrzsOf)l6MlIscJjEbiidHMwWFIJDShIcAG55S9lmZ4WbJMkJScVJjNy0TFhjL)RLuHDKu(DLuUHVhnvaYC2Z)wsQGkjLfqs(quDmrvqprLFCprL)XfvWUbvrr1H(w8AAQ6YNiETmeTUkAUOLM4COVFxTJliVn)IB73eQGGFREg12tqtkkYFhP6yg0x(n4N5gDwT44FGsm8hPe96Pe72Dl4vkrTu9VV2B1NKDmTy0hT3(hV9wY7V92q0sgKqmQaEjKTltYn2(mjMlfxbtZHDnI83ZVWvRmgIYH9x4MBxNLxDXElbV(PKMRNN08mPe7ZUMv)WYznVn0GMARgdZE1l(M19jxqHUsTwpsZKBaYxGHCSHGzYnFMqxVrM7BKpYUuuxOB9teUDoT4N3difht1RTF1vuxR3XQf(oX1cFNH1cF3rMwWlxRFdH2fal6ZODmVnWKJa8nxPALWZJC0JmWKyTgqZjGJ(mE0p2dS54mkJ1nl9IAoEYT)XAdSP09QfBbbVDMEnyKvsLS9oauNP4is1(eLlK6H78oqlOhQz2d7oMfxnc)bvPUUlb86MgKDYE4wv0udpZ8)6zbGrDD4pOUocQld77Cd641GgNcB5uZzZaKyiQT9QXPOgNCBCcoo9Wr)2d9yFM9VESpp3ESp3xZ(8pp2NBRSmSjlJoj9Z1Ux3nmTqOWO6Weo02O16Y3Jj7EcMS5iQttKpnj7q7V3up41)yWR2yB4n41WR96H)Nem9qPDeJgqYVYAJmS1376dA7FfiTZ3bPB9Xo)FuhQJ2sPpSfgEcydEQTdCYWxjSj0vROPWfN3RtWK2FMV(NjeEmUR3XHV2i8P5UDZlNrwwLqSqDZT2xyodUO(blpfgU6zWEMUfGAdZLum76TLWkKOPfPmkr)r5wba)xj8d)ja", "!EUI_vs12sQnmm0VOUtcbyzDEcyGwg2l0f22P9nJJH4bh7m2oLLLj)7vsMBZ(u7tOijlPZrhXX5(7z)r68kRXKLp33LfoulHF20O14Nf8a)4CF69mlKNtvi9tExOBkKfRM77Z4ffwJhZyaBIwl9vsN8TzpPmQkE9rS(v3yln81A6PGFE9s1hst6GbqNhWQTEvageiXEWhktaQ)4jpVAYRyyNuVGCoGT6LfVo7RFdQsk7DZxst6KJMhqZ(5T0WuzB8sCMN8EWXhfm(Pyt9L29txSeSttOpgBTUcmwAhM2k44e8KfGzFMY4b8cr6FjYItZieDTneSvq0Slrxk4Aap31TxovFbey3zNzKZSOZl1jJfS1G)uMGgKZztiQ7jNxY(Em7hLBcqWhG5liDCraPuaGez2PBovT1W7KUXwT1HlhMZKC3GinTfnZiZ1OzxIXso1lc79ygjqDe0bACKw9XhCxXYWbTePQEO3XAU3ReND2dOtEnYBcLtOLey3yDyHgrtZTHsonHrfqoUAIogIJuoHVOJ3o1jcltPQ28zxDzRdMrCXUToBJHwNpej6pTkbzCnxOchmPjj50sNs7LnB8YWVmFjYFzSsi9lkNJeLI1UEudS1nRIGZPKqZEXOvg5kcuBDsE4h8gDGK41wxGR9RAjodR5VT2Qyn8qgDsiNdXJOX2QAUlujnHvTTF(GAASx0r0MBSVEqb8pPDsU7HO2Hu3innte7gmcIl02Z8kPNgY1BhQRl54d7MF5UiUYw9)CyE1jEwMC6MmjVfHda1BGZ3BuIDfo((JyfuWascHU4JodKOQG7elR5W)o1pj)gapf)Zhn)GTja3qdFDm(TJxOA8gur3suWELPWUF5oL5rRDhsDr9iXUfkpwQFEjNOSr2OgkeWwGgTZsnQFIgpCY)pCp1skRgdkTEKgsAzXnIsRZFmEVTxvekFIheLKJuwPuTTmC1tgdxlqhhrI6JTNCcQefxpRcvxO0cgmnOicxXx7Fb"];
    // Keep the four literal recovery strings discoverable by the custom layout editor.
    const fullProfile='!EUI_'+'Cb5rwoommq0R04SF0B6Co3oSMweweVMgqdbLJx(HbpPELi(QqOQJpkJuBaVGmr9M8O0xf23aXpRADUuPrh0rvDgP4OopAa56DvUwdyM(OmuPngMKOIUDux7CGSg8WS7pVkGmDH2lPM7OKF2Q9W9vrTtJGHQwbUWHhoO9Mpd7DWnr6Ge9sNweSQaZsxZrCA7FA5TN7CrAF1YYOhPEwJP9KFdKEPdmtZRCzBiW0c0eS0WUtISUNy3byTnCc27e8TOtqQM6hHJvu768XsDsIgLQ)G3kuSknB2Jaf0jpkD(HYgRpWrGlpWApV9k0d5miLH8wQSjTFok4s0HH9PWZTvVxYxw55DOXa03S91fxLO9)l9CxJvtDk(QYHvFn1652ABs3OtZlLyxKTNKWDuw0apc7xIKzAoX)QuCdtHpXda1PekzHpRR88uyxyAgvXTu4VchNeomszxYG)5hDhm5FY)pT6gqIYqFLdkPa7n)XvLROGMAJUGarIzwWI0JPSfiZL6MNGvHIdk1FG12mySIBdVU6dnvdxYo2JuDzMgusBykZUa2itZXxTEn0OnXCgUq7lrv1VAFNS1ACCL(vzEa(x8(gxbbcZc0WaUxVP)mjkbFAhBFSvy50F97(PkvswYkbAs6z9B6RIDj5sLkv7LsZQBk4iinNEamYbnahnOg8ktjeC90dOfvsZkH5CbU5qA)OlYZV48R(Pt)XCbP3JmNJ2GDycxWsJjwTbyXwfvTY6QD()seKq2s8rFXJ3GpgiESaEm(GViWaXNfQycmmfjXBwASb9Yw00XGTcWEoAjTL7bEWLflbo7HDDWwdG65L1Aa5T3wwXGPO5DKqbk8mMutJisv)4n4JHcc0JKXUyXIEg)D1)VWeSa((AXmdYaYZ7515dd2Iopb0wN31sPFSoV7315vtm9P059)NLo)tOY7APYhNLFXLNDY0VRT)s02t3I2EYG2U)ZRT7hTfTDcOT2EYyL9GFVu2raGG6hBw8rsU6VPk9XpHsVBYF3v6Z3jL(GVR0)hOl(WS3Djgxp(09cvCVaNdWuoULuU9qoY3Sd2TPT)JxC1p9HlEv(HNHgk4WgKK3dfN0iR6mG9vHFRV41RkU)nfvRzKUhXmzDZaCkegjuu1WNaqaje)S2zCu6WAa9Q45yn0vSEU60dr)XL3vIcBiehbe8CGonbJG4b7fTfZaosDKiEChc44tkN0Htk3HdkxxK9NMndN65nZfk1R75nReBo6XX4jqJNWGbefgDWxuwVd(8ghi5B50lmRgfm3Wux(g20uio83leh97fIJ)9cXj)EH40FhqCiIyxNFhWCA218I6zSnlkW3UXc7OocC2suheq7OocTdZW2xYEg9Hx262NiqGT73FRrsyZhhfHK)bB3H4Ze0)Z6S3o0GNZt53UlXT7RDp9uAhV0tezukUYjzNxcZ75LdTLVT1fSfdF2uvSvpaIic0Zw(NnjCjJtKW3(YMKnVRyjUMs3VTSQQBAA(KaKy1UI1(SboK(BrCdONn3uZYyECbVal45Gl4lB6lrvu76ugM12uwZHLCYjVk)KRWnvhR6se4Mvjk7H6)xVakoQhRtD0L)yVqfGactEUAu5)1qvKetes8dK4iWXosnch6qGnrIgkHfpjw(FDJr8yA4ExOhK)ehzsr4o)xxZwZa8Xx3)1qwcsxM8ixNbsZdY(XsOA)2JEEaLjeAsmRt(5L1LRkAfsiR0pR1ur4fTY8TOmxBLYv7)(cFm6aIy0s2pW7koIl8BelcPC6LxRJVCsdyUukCx1mt4CsgDyzDp66a1tuJmi7JMz5uSJ(dJE9SIky)8)fidnDgmWNua9fa9jGd4XpJ30sbGkie1Sf7OajWHzhJZgtLuOKwIrqxmJJSuydsvSkq68AxCSGCmh5AH7DT5RDOJgK)iRuLv(zeuJ5qoskKKaeXqqaoejjK4sLaEDpZ0xgI112GG(MWbRqZ(0sW6CT44mLy0whLXznY0hCDOyCOPjtrdnjPlFWGKd1Rhe3Tumi50MddNzE)f1vL1meKdmhwb)nfRR4cr82MoErvFo5VgX5hAAwr4atO3Zra8qSzttAw1w0XxHzxrwHnvOuwH)mUZQXCIk6(P5iNt10iyeVSsfO6IvmKVmPQz98FiVz9SB)H3D5MrHL9gbDdYCl53ALvuKeCDqGidrUkIhYZJqdQ8)abbk(UGSI18gCElW4fi5yFCEHWxYwXe619O0sp64boARf0d94yrv3qDgC6CTDJhIbk0dtcdjH72IxxiQRI7yZb9MVzR3UUe7gLsigocArzvLbi0Ca(M1Pa10XWShA7yTiHuuvUSEKvnqQJdCqKodeCc4ZFaniqzkpTPBvbh3cvGFwYqljZqQu5cqE(MIkqo1nR7e(Bix0TDG93UhTmaRIIWnoyu5hCoWE1tajc4HhAB3wDdwxlnOTJo3svEBDDKUjNx09PCuszkqpuE9xHzZNCWW7NIVNQF)iuQq)kA8ivypdIIROhvsEIDTxONvrxW5bUPHKsExTJXBGrbxVVPTQJAJMg(SBu3WXBu3iRnA84DkCWPJvm36yHxUszDvYqwYQzDfvF2yJsNc6Tk5p)5RD0xi2wrf)wI3Ag5yOPG4rfc56eGIxkThq4gFVQHixYssWamW8mMwPVQ4oyPDwVc7hPEIhx2d6dpkn7SesEdxACKdf7JjnDWwLY(dbc2LW1AQAwtk45L8kgXEO0afWnlqmnGNhoGO2QRA5pcFjBjYA6ZjKrXS)ZRR)0e4KxyOpWKh8RnN9zQAUR7EBrxT(ykM2os4VN8abhwji8ezsihwX646Se8blUmih15G6mgey)H3Cd4GTeOQZkUHvHuveQT23yk4tjWGobfbIcoSEK8A2ap92Bz16ucCKlmnNT5S1ho8FawLPtpXj9qCrqlcR7yi3gRE9hRrZgvcR94Po5qhT(jQ4FQ0LqxrzLaDlNnFSGergG67er0cJgKS3fzYINitt98I6ILSoIDpB(QJgNQs6q(S7P6BKdPhTMl82SFiXJ8BfljWE78x9iJ7YaUYn9U7J18WCBO8ZdWMOHfJFqo64XCQJKfsWY6tXl6hzx)gmizdLWePTH8gC1AQzpB2Urum1g1qpFO0XYgzORLSSOmaapNr1D3ik7zIYeRR(RsxqhW4vuKTAaNsX3QbCeciWkgZ4d2wuOWotBkgFHSdtVOncJVGijmr2Ke76e9f15LwErDAbqEnbX4SspTN(KY731tQVFsbwZxVyHwRckLl9U(uIMYtRn558N9zKn)ok0IFhfBXVJsTZ(k83cgESma9GSErcQsYRp3MG3sGdtUTGlciEg(GLfsDe)2L3cNTsGC)J7hEcjO4mmJXN4Kjg3KO3myJ65joxxme2GSFQLZH0Ilm7jBIGcXjjYZ5(A)akgyiiCpxXQ6p8zhZGiCKPZhna9AEhLsMVSy8S5L8JAEqwIEVKdg4etTji5uTG7MbhpAyQk1VMJj1kIWkw9Mye8bzqA7IyHBmouxXCmQsJYQ6Bagk(pWJEZjxL)tto8mbnRh8LLFiv8hClPRgWoMzPtGgjtBKlmEVpVJ91BfmHexzpRBlQzv7uj(Pv247uD70rkhuxZ62RMgmuymWkcREoKrb7wSJif3iAkEGnpBZnTF8WseOBRAGEjCjnhpnNBNOWuzBnkellqy0(CQbWxxdaqjqIKTaozlD21ZXEw7ivfHhkiAOdf7w)OnIZBk63FZprHk7pixCZK6H6(2ZZ7GdikcxVS)TgIvS(pPns7ASAxo1NTkREMvzf4j6KNPkiyAtuDjC4ywwMjur346B(xm8mXAKu5HgWd)2jpJE6tT00lsmEOe45fOntn176jh4uOlKVUDQXuVEwxtvfgfoucVgYZCaMbmkCAUd2P7)DIe7FOP2Ip8xplQEoYTlMR74kVgsJGvP9WzyiGI4piyxrMh1ao1gWrkRMrKOc9f63p169H57MAW(mxBxxJbKbCAbLI60gQk0tD8vTNHgAOIHrVasMyiGSQM7P6(xoEXdri6vfFvVC0R61jv8kPXOA3(sD3CjybamQAgxbhAR7RXUTy)Ns411L8PDqiRuAUT6KEr(wr3sgF3swvxAoFPMowUf2U2(kB046lXZeWs5nf7p6I8i0j3C7f6gWgvuoGr30Vp2DcCD09clepD2Mc)tABiqYsoCDhvF)X5t4rwvMdJIhP6QhPk9hhS)RH6r2fAlU5eiyp0v41m2Ck4ZHBtv(iuQZGtZZOSCEjvp3hHsCI4Kb(a1wAWpC5sQKyoWleo3pB7UbAChAJ8aPwmMTMGfALXWg8txbG(lbLkiTkkHuO82dPSLGVL3WlQKd2I31fDrjbpeQiGf0L9vxjmtr8XIv6TDfTMxR2JV4TVAhoq2DjapbQpSQsKa7u7eFFHnHlMqLALVgPwKDpabDcOnYBpWPpXaAJ(PeXtiEyVO2)B2NFxAcwlRj0tTHAUG7tHiqeDBr)Xs6x224Mo(5m(TnZX3o5H2sAuApadQpSJYEfvmu7EZHtfQ7Bxzt3p021mRh9U3URDwqRy45zPweJ9OIZa1b0ao1JG(pdciPrrha)KKOSjd6ay1EVMMb1JPaatlW2yEmP3(mQu(BQsfnsLYFSkLB0(OtfKr2E(ZsLkqPsjzi5FxPABkvbwkv(jwkv(BrPIonkrrukfUILLZ0zOrI4ljSjcmLWZxS)UjR76zVSVlX87G2jXkEPFzS5xc6K9n17bPEuf4x(f8Du(0sDXJ(kAIrFnnrplnXXE3c2qt0n63v3BKG4tOlg)hU7TV7ElF)DVLMDtfqqvL9qUgsVm54dOFg6(VmWMgUSnuNPnVplYa7vc4dz1qHNNRtfjx4VKrzDTObIaCQoBhb3KGsaO(FsplHmkTgCJUaxlQwbdLeGAZT6FDfP(WhlI6cERVN1jNJH85LnDypofRTVkev7)Ocjdk(oP6KUbMaL6NoxBGxylrtLeusJa77IX3SPqIWmgGsfor(f24wvUJPLvvJPsVyT5jxBZAHss6sCXUMvSIkUrfBbhvBFfWuhUellk7654WJZduY0JIOe7nhtXxjf)qfPRk0NMZE8JquvLZi5m6zXSaMHUaM6sCeORFPpXTh9vH6pkY4J02M9Ijb1rFL(JI1FKR(JCX)4iAP0)zj2TPCcv0nBraISTp8f1GQc)3jDC5IfLZaVHpkiWCJC3TzN(rBHD65Tj7ZMd7)eStB6YH0NWv)A0CS9)DsQkK4WdX26DWgLVbvrazEoAOd3MK0XpclrfUmJRPAOIXRPcjpRwHgQBXAgzU(Ma5PHAGaYtOakslBWdqvr8Fgr(28P6glj4T2vcJ(KOTCKsQC(kKtuiIDVH)Ey4LCTpKoYr5TrdqlE0ZivGCkYfjW1n)xrsaPJd1LsIk9POu(5ITcXYPlFDSgmsQtxxvLlobPD9PqTah250cNAm0WPi9nMBcTrm52CdbJRkkvEaTLTdjPycK(CKQPjRQsjVrggORU6O8RcjyxPd2JYJJaJfbNFBFkfPhfqhqaRRl50qdH556R(IY5IJfe7jume01Z6Qlo7eeu9GOLlra4TD9XPBOVgzmGs)uqYX0ay8u4Dw6AG)rPomaMoM6rOjeuL6ROEB6U1eqJ(A995BVV)7HY70369fxUjrJqgkgm6U0JLgeJ09k2QsSjwukaZP7a3NfCGo1qQ(ayNyG(YyrXb)afdgSKPocapsa0(GmUJbidvho)0X2knQOMsskKWaDn0oKdkC3ovWJ6ab6nsIruL6BaSVMNtgmV)wyFN3GNOKGFtlR(J330vnhNbskKiWNP6xWH53FEzFpS4K7QYdxjFxwHWoMODzxupb)t8mvvKJ7bUgObagjoRP5t9XQ7RUkdrKaF7WCOunyRlPc(JLQvvOxCivthFbD5LsRJezoR4ryRRVvMufBCDOlQ65f8z3ka4kB3MgIFgAMc9VJTSf(mcikAxwu9tRAB6qwksyvydF07VV8Fb';
    const trackerOn='!EUI_'+'TovxZPnmqWFrPdYagq8ucfimKoLcM2z6BY2ky1kKCLK5Rm8FV3j5yiUV2NGDVt3E3ENFBPDa9a3yfALQ74L2Eu35so8ZRvsjcZzo2BlTKbunKNrKZTtpLjRY55jlTXuwEUwzHmI6sNkLC7EUHVDX3Q4wxIHL9BUbFEe9pFKzaLRyPsFviDOhewrQqkCNXAkpYoBxAhsl1wHd6n4b9bGq5aYKVUA9I5pNGjy4Yv)dnHEs9quNOX4FpREG0z8vSxl4IDfofzqVXydKU7rzzbt15teFQDPoHtYNPvUnIlCfbneCWt)fpZjo0kYiAwL1P3VsB)F0EesD9(Hi3vOII9X7xt(f2PNVV7bdneyUrFCB5S7sDtMrlLPmd0tf4sdI1dMDwo30A2IPvw(tsXLlmt(g3zy49fcyNizwRiRHCyD1)Pw1Yh6cg5A0e7xdMJG4AWtiyqWiHqgwUGRCtd7(zEx)g9NfgWP((01jlM84l(w5wWjAP2FlrnVRgHU7DTi00GsGvg1PEC3uOp6he)BdZwiYwl)XSmOQZWlHahoeJIhFJyEBcCygHchhovAErnEElCt(Kr3zF3RDZwhdGLBOFTFplw0HDBZILEyVaRfgZeD5lcLFv1H6ca4YeUbs5s9rVrlfFu8(EMgvdWg5cWgDg5H1FXeUaHTR2G2mEl456bCt0gfyMWsRYcSxVE1lEjZ4em5I9LAJlX)9yMe3RG7(Q2WHd1R)fa';
    const key='cloudtouch.eui.thumb35.lastCopy';
    const dock=make('section','eui-copy'),note=make('div'),row=make('div','fg-row');
    const actions=make('div','fg-row'),manual=make('textarea');
    dock.hidden=true;row.hidden=true;dock.setAttribute('aria-label','Right-thumb v35 codes');
    note.setAttribute('role','status');manual.hidden=true;manual.readOnly=true;manual.setAttribute('aria-label','Manual EUI copy');
    let last=0,busy=false;
    try{last=Number(localStorage.getItem(key))||0;}catch{}
    async function copyProfile(code,n=0){
      if(busy||dock.hidden)return;
      busy=true;manual.hidden=true;note.textContent='Copying…';
      try{
        await navigator.clipboard.writeText(code);
        if(n){last=n;try{localStorage.setItem(key,String(n));}catch{}highlight();}
        note.textContent=n?'Part '+n+'/'+parts.length+' copied':code===trackerOn?'Quest tracker copied':'Preset copied · Paste in EUI Import';
      }catch{
        note.textContent='Select all and copy.';manual.value=code;manual.hidden=false;manual.focus?.();manual.select?.();
      }finally{busy=false;}
    }
    const start=action('Copy EUI preset · v35',()=>{
      if(edit||busy)return;
      reset('eui-copy');panel.hidden=true;onOpen();dock.hidden=false;row.hidden=true;restore.hidden=true;
      copyProfile(fullProfile);
    });
    start.setAttribute('aria-label','Copy EUI profile');
    const recovery=action('Split codes',()=>{
      row.hidden=!row.hidden;restore.hidden=row.hidden;manual.hidden=true;
      note.textContent=row.hidden?'EUI import':'Import parts 1–'+parts.length+' in order.';
    });
    recovery.setAttribute('aria-label','Split codes');
    const full=action('Copy preset',()=>{row.hidden=true;restore.hidden=true;copyProfile(fullProfile);});
    full.setAttribute('aria-label','Copy full profile again');
    const buttons=parts.map((code,i)=>{
      const button=action(String(i+1),()=>copyProfile(code,i+1));button.setAttribute('aria-label','Copy EUI part '+(i+1));
      row.append(button);return button;
    });
    const restore=action('Restore quest tracker',()=>copyProfile(trackerOn));
    const tooltipCommand='/run local p=EllesmereUI.GetActiveProfileData() if p then p.tooltipFixedPos={centerX=-440,centerY=30} EllesmereUIDB.tooltipAnchorCursor=false EllesmereUIDB.tooltipFontScale=.9 end';
    const tip=action('Copy tooltip fix',async()=>{
      if(busy)return;
      try{await navigator.clipboard.writeText(tooltipCommand);note.textContent='Paste in WoW chat, then /reload.';}
      catch{manual.value=tooltipCommand;manual.hidden=false;manual.focus?.();manual.select?.();}
    });
    tip.setAttribute('aria-label','Copy fixed tooltip position');
    restore.hidden=true;restore.setAttribute('aria-label','Restore EUI quest tracker');
    const close=action('×',()=>{dock.hidden=true;});close.setAttribute('aria-label','Close EUI codes');
    actions.append(full,recovery,close);dock.append(note,actions,row,restore,tip,manual);host.append(dock);
    for(const type of ['pointerdown','pointermove','pointerup','pointercancel','touchstart','touchmove','touchend','touchcancel','click'])dock.addEventListener(type,e=>e.stopPropagation());
    function highlight(){buttons.forEach((b,i)=>b.classList.toggle('suggested',i===last));}
    highlight();
    function render(){start.disabled=edit;if(edit||!panel.hidden)dock.hidden=true;}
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
      const advanced=make('details','binding-copy');advanced.append(make('summary','','Key bindings'),slot,key);
      const feedback=make('div'),manual=make('textarea');
      feedback.setAttribute('role','status');manual.readOnly=true;manual.hidden=true;manual.setAttribute('aria-label','Manual setup copy');
      for(const [label,value] of [['Copy ability keybindings',keyImport],['Copy bag and menu keybindings',()=>menuImport],['Copy camera fix',()=>cameraSetup]]){
        const button=action(label,async()=>{
          manual.hidden=true;const code=value();
          if(!code){feedback.textContent='Duplicate or reserved key.';return;}
          try{await navigator.clipboard.writeText(code);feedback.textContent='Copied · Paste in WoW chat';}
          catch{feedback.textContent='Select all and copy.';manual.value=code;manual.hidden=false;manual.focus?.();manual.select?.();}
        });
        button.setAttribute('aria-label',label);advanced.append(button);
      }
      advanced.append(feedback,manual);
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
      :host(.inventory-open) .pip-toggle{top:env(safe-area-inset-top,0px)}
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
      .eui-copy [hidden],.panel [hidden]{display:none!important}
      .panel textarea[aria-label='Manual analysis report']{width:100%;min-height:100px;box-sizing:border-box;font:16px monospace;user-select:text;-webkit-user-select:text;}
      .binding-copy textarea,.eui-copy textarea{width:100%;font:16px monospace;user-select:text;-webkit-user-select:text;-webkit-touch-callout:default}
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
      :host(.wow-simple) .hud .ctrl.stick.run-locked::after{content:"";position:absolute;top:0;left:50%;transform:translate(-50%,-40%);width:24px;height:24px;border-radius:50%;background:#25292de8 url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='1.8'%3E%3Crect x='6' y='10' width='12' height='10' rx='2'/%3E%3Cpath d='M8 10V8a4 4 0 0 1 8 0v2m-4 4v3'/%3E%3C/svg%3E") center/20px no-repeat;pointer-events:none}
      :host(.wow-simple) .hud .ctrl.stick.run-locked{opacity:1!important}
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
      :host(.wow-simple) .hud>.utility.utility-right[aria-pressed=true]{background:#3c6556e8;outline:2px solid #c5e9d9;box-shadow:inset 0 0 0 2px #264438}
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
    bindInstantControl(autoButton,()=>!autoButton.hidden&&canControl()&&!edit&&settings.autoRunButton,toggleAuto);
    paintAuto();
    function syncAutoButton(){
      const mv=nodes.get('move');
      autoButton.hidden=!settings.autoRunButton||!canControl()||edit||!mv||mv.hidden;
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
      wowRightBridge.cancel();clearScreenGesture();closeUtilities();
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
      root.classList.toggle('inventory-open',itemContext());
      syncAutoButton();
      thumb.render();
      bag.setAttribute('aria-pressed',String(openPanel==='B'));
      bag.hidden=menu.hidden=!(profile==='wow'&&settings.ctUtilities&&enabled&&visible&&!edit&&panel?.hidden);
      if(bag.hidden)closeUtilities();
      if(bag.hidden&&escape.hidden)return;
      const r=hud.getBoundingClientRect(),scale=Math.min(innerWidth/1360,innerHeight/640);
      const x=innerWidth/2-(r.left||0);
      const designY=innerHeight/2+280*scale-(r.top||0);
      const bottomInset=Math.max(12,Math.min(24,20*scale));
      const y=Math.min(designY,r.height-bottomInset-Math.min(48*scale,26));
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
      pipOpen=active;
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
        pipChanging=true;pip.disabled=true;
        try{
          if(document.pictureInPictureElement===selected&&document.exitPictureInPicture)
            await document.exitPictureInPicture();
          else if(selected.webkitSetPresentationMode)selected.webkitSetPresentationMode('inline');
          else message('Use the floating window’s return button.');
        }catch{message('Use the floating window’s return button.');}
        finally{pip.disabled=false;refreshWindow();pipChanging=false;}
        return;
      }
      refreshWindow();
      analysis.mark('pipAttempts');
      const {video,canvas}=mirror?.active?{video:mirror.video}:gameSurface();
      if(document.pictureInPictureEnabled===false){analysis.mark('pipFailures');return message('Picture in Picture is blocked on this page.');}
      if(!video){
        if(!canvas?.captureStream){analysis.mark('pipFailures');return message('Wait for a compatible game stream, then try again.');}
        pip.disabled=true;
        message('Preparing floating video…');
        mirror=canvasPlayer(canvas,sh,
          ()=>{pip.disabled=false;message('Tap to open the floating video',toggleWindow);},
          ()=>{analysis.mark('pipFailures');pip.disabled=false;message('This stream cannot open in Picture in Picture.');});
        return;
      }
      if(video.readyState<2||video.paused){analysis.mark('pipFailures');return message('Wait for gameplay to resume and try again.');}
      pipChanging=true;reset('pip');pip.disabled=true;selected=video;
      for(const name of modeEvents)video.addEventListener?.(name,refreshWindow);
      try{
        if(!await floatGame(video,document)){
          analysis.mark('pipFailures');
          mirror?.close();
          message('Picture in Picture unavailable for this stream. Keep Safari open.');
        }
      }finally{pip.disabled=false;refreshWindow();pipChanging=false;}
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
    panel=make('div','panel');panel.hidden=true;const head=make('div','line');head.append(make('h2','','Touch controls · v1.1.257'),iconButton('close','Close settings',()=>{panel.hidden=true;sync();}));panel.append(head);status=make('div','status');panel.append(status);

    const euiCopy=createEuiCopy(sh,sync);panel.append(euiCopy.start);
    const controls={},sliderReadouts=new Map();
    const hover=make('details');hover.append(make('summary','','Hovering buttons'));panel.append(hover);
    function check(label,k,host){
      const l=make('label'),i=make('input');i.type='checkbox';i.checked=!!settings[k];
      i.addEventListener('change',()=>{reset();settings[k]=i.checked;config=activeConfig();save();layout();refreshFade();sync();});
      l.append(i,document.createTextNode(' '+label));host.append(l);controls[k]=i;
    }
    check('Direct keys','thumbDirect',hover);
    check('Alignment guides · 10 s','thumbGuide',hover);
    thumb.editor(hover);
    const floatingControls=make('details');floatingControls.append(make('summary','','Floating controls'));hover.append(floatingControls);
    function slider(label,k,min,max,step){
      const l=make('label','',label),i=make('input'),readout=make('span');
      i.type='range';i.min=min;i.max=max;i.step=step;i.value=settings[k];i.setAttribute('aria-label',label);
      const refresh=()=>{readout.textContent=i.value;i.setAttribute('aria-valuetext',i.value);};
      sliderReadouts.set(k,refresh);refresh();
      i.addEventListener('input',()=>{refresh();settings[k]=Number(i.value);layout();});i.addEventListener('change',save);
      l.append(readout,i);floatingControls.append(l);
    }
    slider('Control size','size',.65,1.4,.05);
    slider('Control opacity','opacity',.2,1,.05);
    const editRow=make('div','line');const editButton=iconButton('edit','Move controls',()=>{reset();edit=!edit;visible=true;hud.hidden=false;hud.classList.toggle('editing',edit);panel.hidden=true;sync();});const resetButton=iconButton('reset','Reset control positions',()=>{if(!confirm('Reset all control positions and sizes?'))return;reset();settings.positions={};settings.controlScales={};save();layout();});const editLabel=make('span','','Move / reset layout');editRow.append(editLabel,editButton,resetButton);floatingControls.append(editRow);
    const scaleDetails=make('details');scaleDetails.append(make('summary','','Individual control layout'));const scaleSelect=make('select'),scaleRange=make('input'),scaleLabel=make('label','','Selected control size');scaleSelect.setAttribute('aria-label','Control to resize');scaleRange.type='range';scaleRange.min='.6';scaleRange.max='1.6';scaleRange.step='.05';scaleRange.setAttribute('aria-label','Individual control size');scaleLabel.append(scaleRange);const positionX=make('input'),positionY=make('input');for(const [i,min,max,label] of [[positionX,3,97,'Horizontal position'],[positionY,6,94,'Vertical position']]){i.type='range';i.min=min;i.max=max;i.step=1;i.setAttribute('aria-label',label);}const xLabel=make('label','','Horizontal position'),yLabel=make('label','','Vertical position');xLabel.append(positionX);yLabel.append(positionY);scaleDetails.append(scaleSelect,scaleLabel,xLabel,yLabel,action('Reset selected control',()=>{if(resetIndividualLayout(scaleSelect.value)){reset();save();layout();refreshScaleEditor();}}));layoutWarning=make('div','hint','Layout overlap check');scaleDetails.append(layoutWarning);floatingControls.append(scaleDetails);scaleDetails.addEventListener('toggle',()=>root.classList.toggle('layout-preview',scaleDetails.open));function refreshScaleEditor(){const selected=scaleSelect.value;scaleSelect.replaceChildren();for(const [id,,label] of config){const o=make('option','',label);o.value=id;scaleSelect.append(o);}if(config.some(c=>c[0]===selected))scaleSelect.value=selected;scaleRange.value=controlScale(scaleSelect.value);refreshPositionEditor();}function refreshPositionEditor(){const row=config.find(c=>c[0]===scaleSelect.value);if(!row)return;const p=displayPosition(row[0],row[3],row[4]);positionX.value=Math.round(Math.max(3,Math.min(97,p[0])));positionY.value=Math.round(Math.max(6,Math.min(94,p[1])));}scaleSelect.addEventListener('change',()=>{scaleRange.value=controlScale(scaleSelect.value);refreshPositionEditor();});for(const i of [positionX,positionY])i.addEventListener('input',()=>{if(setIndividualPosition(scaleSelect.value,Number(positionX.value),Number(positionY.value))){save();layout();}});scaleRange.addEventListener('input',()=>{if(setIndividualScale(scaleSelect.value,Number(scaleRange.value))){save();layout();}});
    check('Backpack and menu','ctUtilities',floatingControls);
    check('Auto-run','autoRunButton',floatingControls);
    check('Show Interact','wowInteract',floatingControls);
    check('Fade idle controls','fadeControls',floatingControls);

    const review=make('details');review.append(make('summary','','Gameplay analysis'));
    const reviewInfo=make('div','status','Optional local test · no video or chat. Stops after 30 minutes.');
    reviewInfo.setAttribute('role','status');
    const reviewNotes=make('ul');reviewNotes.hidden=true;
    const reviewText=make('textarea');reviewText.readOnly=true;reviewText.hidden=true;reviewText.setAttribute('aria-label','Manual analysis report');
    const reviewToggle=action('Start analysis',()=>{
      if(analysis.running){analysis.stop();renderReview();return;}
      if(!analysis.start({screenTurnGain:settings.screenTurnGain,swipeGain:settings.swipeGain,swipeStop:settings.swipeStop,
        wowMouseSlop:settings.wowMouseSlop,verticalRatio:settings.verticalRatio,size:settings.size,opacity:settings.opacity,
        rightOffsetX:settings.rightOffsetX,rightOffsetY:settings.rightOffsetY,...analysisViewport(),
        controllerInstalled:installed,controllerConnected:enabled,precision:!!settings.wowPrecision,adaptive:!!settings.adaptiveCamera,
        autoRunButton:!!settings.autoRunButton,directKeys:!!settings.thumbDirect},renderReview))return;
      reviewText.hidden=true;reviewText.value='';panel.hidden=true;sync();
    });
    reviewToggle.setAttribute('aria-label','Start or stop gameplay analysis');
    const reviewCopy=action('Copy report',async()=>{
      const report=analysis.report;if(!report)return;
      const body='Cloud Touch gameplay analysis\n'+JSON.stringify(report,null,2);
      try{await navigator.clipboard.writeText(body);if(analysis.report===report)reviewInfo.textContent='Report copied. Paste it in ChatGPT.';}
      catch(_){if(analysis.report===report){reviewText.value=body;reviewText.hidden=false;reviewText.focus?.();reviewText.select?.();}}
    });
    reviewCopy.setAttribute('aria-label','Copy gameplay analysis report');
    const reviewClear=action('Clear report',()=>{analysis.clear();reviewText.value='';reviewText.hidden=true;renderReview();});
    reviewClear.setAttribute('aria-label','Clear gameplay analysis report');
    function renderReview(){
      reviewToggle.textContent=analysis.running?'Stop analysis':'Start analysis';
      reviewCopy.hidden=reviewClear.hidden=reviewNotes.hidden=!analysis.report;
      reviewNotes.replaceChildren(...(analysis.report?.observations||[]).map(note=>make('li','',note)));
      if(analysis.running)reviewInfo.textContent='Analysis running · play normally, then stop here.';
      else if(analysis.report){
        const r=analysis.report,s=r.summary,percent=n=>n===null?'n/a':n+'%';
        reviewInfo.textContent='Test complete · '+r.elapsedSeconds+'s · Saturation '+percent(s.cameraSaturationPercent)+' · Duplicate resets skipped '+percent(s.duplicateLayoutResetPercent)+' · Controller uptime '+percent(s.controllerUptimePercent);
      }
      else reviewInfo.textContent='Optional local test · no video or chat. Stops after 30 minutes.';
    }
    review.append(reviewInfo,reviewToggle,reviewNotes,reviewCopy,reviewClear,reviewText);panel.append(review);renderReview();
    review.addEventListener('toggle',renderReview);
    window.addEventListener('pagehide',()=>{if(analysis.running){analysis.stop();renderReview();}});
    sh.append(panel);document.body.append(root);
    visible=true;hud.hidden=false;layout();

    const done=iconButton('check','Finish editing',()=>{reset();edit=false;toolbarExpanded=false;hud.classList.remove('editing');layout();sync();});done.classList.add('toolbar-done');done.hidden=true;bar.append(done);
    function sync(){renderReview();pip.hidden=edit||!panel.hidden||!visible;euiCopy.render();syncUtilities();for(const refresh of sliderReadouts.values())refresh();refreshScaleEditor();syncToolbar();modeHint.textContent='Native touch · tap eye to resume';root.classList.toggle('settings-open',!panel.hidden);
      if(!fadingEnabled()||edit||!visible){hud.classList.remove('idle');clearTimeout(fadeTimer);fadeTimer=null;}power.classList.toggle('on',enabled);setIcon(power,'power',enabled?'Disconnect controller':'Connect controller');setIcon(eye,visible?'eye':'hidden',visible?'Native mouse / touch mode':'Resume gameplay controls');eye.setAttribute('aria-pressed',String(!visible));gear.classList.toggle('on',!panel.hidden);done.hidden=!edit;root.classList.toggle('wow-simple',isWoW());update();
    }
    let pausedPad=null;
    function handoff(){
      let physical=false;
      try{physical=profile==='wow'&&Array.from(native()||[]).some(p=>p&&p.connected!==false&&p!==pad);}catch(_){return;}
      if(physical&&!pausedPad){
        pausedPad={enabled,visible};reset('physical-controller');if(enabled)toggle(false,'physical-handoff');
        visible=false;hud.hidden=true;edit=false;hud.classList.remove('editing');
      }else if(!physical&&pausedPad){
        const prev=pausedPad;pausedPad=null;visible=prev.visible;hud.hidden=!visible;
        if(prev.enabled&&!enabled)toggle(true,'physical-handoff');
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
