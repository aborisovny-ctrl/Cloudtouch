const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');

test('mobile companion routes navigation, updates a preset, exports layout and retains state in a simulated DOM',async()=>{
  const html=fs.readFileSync(path.join(__dirname,'../companion/index.html'),'utf8');
  class El{
    constructor(id=''){this.id=id;this.children=[];this.dataset={};this.style={};this.value='';this.checked=false;this.hidden=false;this.listeners={};this.attrs={};this.disabled=false;this.classList={add(){},toggle(){}};}
    addEventListener(k,fn){(this.listeners[k]??=[]).push(fn);}
    async fire(k,props={}){for(const fn of this.listeners[k]||[])await fn({target:this,...props});}
    click(){return this.fire('click');}
    setAttribute(k,v){this.attrs[k]=v;}
    getAttribute(k){return this.attrs[k];}
    removeAttribute(k){delete this.attrs[k];}
    append(...els){this.children.push(...els);}
    replaceChildren(...els){this.children=els;}
    remove(){}
    scrollIntoView(){}
  }
  const elements=Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)].map(([,id])=>[id,new El(id)]));
  elements.layoutAspect.value=String(2.125);
  const anchors=['play','controls','setup','eui'].map(id=>{const e=new El();e.setAttribute('href','#'+id);return e;});
  const windowEl=new El(),storage=new Map();
  const src=fs.readFileSync(path.join(__dirname,'../preview/Cloud-Touch.user.js'),'utf8');
  let downloaded=null;
  const originals=new Map();
  function setGlobal(k,v){originals.set(k,Object.getOwnPropertyDescriptor(globalThis,k));Object.defineProperty(globalThis,k,{value:v,writable:true,configurable:true});}
  setGlobal('document',{getElementById:id=>elements[id],createElement:()=>new El(),querySelectorAll:()=>anchors,body:new El(),addEventListener(){},visibilityState:'visible'});
  setGlobal('window',Object.assign(windowEl,{scrollTo(){},matchMedia:()=>({matches:false})}));
  setGlobal('navigator',{userAgent:'iPhone',platform:'iPhone',maxTouchPoints:5,standalone:false});
  setGlobal('location',{hash:''});
  setGlobal('localStorage',{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)});
  setGlobal('confirm',()=>true);
  setGlobal('requestAnimationFrame',fn=>{fn();return 1;});
  setGlobal('fetch',async url=>url.includes('release.json')?{ok:true,json:async()=>({scriptVersion:'1.1.28',previewVersion:'1.1.218',appVersion:'0.4.28',channel:'stable',commit:'a'.repeat(40)})}:{ok:true,text:async()=>src});
  const originalURL=globalThis.URL;
  class MockURL extends originalURL{static createObjectURL(blob){downloaded=blob;return 'blob:test';}static revokeObjectURL(){}}
  setGlobal('URL',MockURL);
  setGlobal('setTimeout',()=>1);
  try{
    const core=pathToFileURL(path.resolve(__dirname,'../companion/core.mjs')).href;
    const source=fs.readFileSync(path.join(__dirname,'../companion/app.mjs'),'utf8').replace("'./core.mjs'",JSON.stringify(core)).replace("import {build} from './build-info.mjs';","const build={appVersion:'0.4.28'};");
    await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
    await Promise.resolve();await Promise.resolve();
    assert.equal(elements.play.hidden,false);assert.equal(elements.controls.hidden,true);
    location.hash='#eui';await windowEl.fire('hashchange');assert.equal(elements.eui.hidden,false);
    location.hash='#forever-preset';await windowEl.fire('hashchange');assert.equal(elements.eui.hidden,false);
    let copied='';navigator.clipboard={writeText:async v=>{copied=v;}};
    await elements.testCopy.click();assert.match(copied,/^!EUI_/);const testProfile=copied;
    await elements.hideCopy.click();assert.match(copied,/^!EUI_/);assert.notEqual(copied,testProfile);
    await elements.classicCopy.click();
    assert.equal(copied,fs.readFileSync(path.join(__dirname,'../presets/Forever-Thumb-v11.txt'),'utf8'));
    await elements.thumbCopy.click();
    assert.equal(copied,fs.readFileSync(path.join(__dirname,'../presets/Forever-Thumb-v18.txt'),'utf8'));
    elements.verifyPaste.value=copied.slice(0,-24);await elements.verifyPaste.fire('input');assert.match(elements.pasteResult.textContent,/missing 24/);
    for(let n=1;n<=4;n++){
      await elements['piece'+n+'Copy'].click();
      assert.equal(copied,fs.readFileSync(path.join(__dirname,'../presets/Forever-Thumb-v18-part'+n+'.txt'),'utf8'));
      assert.ok(elements.euiProgress.textContent.includes(n+' of 4'));
      elements.verifyPaste.value=copied;await elements.verifyPaste.fire('input');assert.match(elements.pasteResult.textContent,/matches exactly/);
    }
    await elements.thumbPrepare.click();
    for(let i=0;i<8;i++)await Promise.resolve();
    await elements.downloadScript.click();
    assert.match(await downloaded.text(),/const warriorPreset = \{"revision":\d+,"native":true\};/);
    location.hash='#controls';await windowEl.fire('hashchange');
    assert.equal(elements.controls.hidden,false);assert.equal(elements.play.hidden,true);
    assert.equal(elements.layoutProfile.value,'wow');
    await elements.applyWowPreset.click();
    const move=elements.layoutBoard.children.find(e=>e.dataset.control==='move');
    const look=elements.layoutBoard.children.find(e=>e.dataset.control==='look');
    assert.equal(move.hidden,false);assert.equal(look.hidden,true);
    elements.showOptional.checked=true;await elements.showOptional.fire('change');assert.equal(look.hidden,false);
    elements.layoutControl.value='jump';await elements.layoutControl.fire('change');elements.layoutX.value='90';
    await elements.layoutX.fire('input');
    const stored=JSON.parse(storage.get('cloud-touch-companion-v1'));
    assert.deepEqual(stored.layouts.wow.controls.jump.position,[90,77]);
    await elements.layoutPrepare.click();
    assert.equal(location.hash,'installer');assert.equal(elements.setup.hidden,false);
    // The prepare action clicks asynchronously; wait for its fetch/text continuations.
    for(let i=0;i<6;i++)await Promise.resolve();
    assert.equal(elements.downloadScript.disabled,false);
    await elements.downloadScript.click();
    const file=await downloaded.text();
    assert.match(file,/const companionLayout = \{"wow":/);
    assert.match(file,/"jump":\{"position":\[90,77\]/);
    assert.match(file,/@version\s+1\.1\.218/);
    assert.equal(elements.downloadScript.hidden,false);assert.equal(elements.saveScript.hidden,true);
    assert.equal(elements.warPreview.children.length,12);
    await elements.warChoose.click();assert.equal(elements.warPreview.children.length,0);assert.equal(elements.warPrepare.disabled,true);
    await elements.warTray.children[1].click();assert.equal(elements.warPreview.children.length,1);
    assert.equal(JSON.parse(storage.get('cloud-touch-warrior-draft-v1')).off.length,11);
    await elements.warReset.click();
    await elements.warPreview.children[2].click();
    assert.equal(elements.warPreview.children.length,11);
    await elements.warTray.children[0].click();
    assert.equal(elements.warPreview.children.length,12);
    await elements.warPreview.children[4].click();
    elements.warShape.value='2';await elements.warShape.fire('change');assert.equal(elements.warPreview.children.length,11);
    await elements.warPrepare.click();
    for(let i=0;i<8;i++)await Promise.resolve();
    await elements.downloadScript.click();
    const warriorFile=await downloaded.text();
    assert.match(warriorFile,/const warriorPreset = \{"revision":\d+,"cols":2,"hidden":\[4\]\};/);
    assert.doesNotMatch(warriorFile,/const companionLayout = \{"wow":/);
  }finally{
    for(const [k,d] of originals){if(d)Object.defineProperty(globalThis,k,d);else delete globalThis[k];}
  }
});

test('All Forever exports include the EUI 10.2.1 profile registry and omit account bundles',()=>{
  // EllesmereGaming/EllesmereUI @ 9d2e334e, EllesmereUI_Profiles.lua ADDON_DB_MAP.
  const source=fs.readFileSync(path.join(__dirname,'../companion/app.mjs'),'utf8');
  const codes=source.match(/!EUI_[A-Za-z0-9()]+/g);
  assert.equal(codes.length,8);
  for(const [index,code] of codes.entries()){
    const bytes=[];
    let bits=0,count=0;
    for(const c of code.slice(5)){
      bits|='abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789()'.indexOf(c)<<count;
      count+=6;
      if(count>=8){bytes.push(bits&255);bits>>>=8;count-=8;}
    }
    const decoded=require('node:zlib').inflateRawSync(Buffer.from(bytes)).toString();
    assert.ok(decoded.includes('Ks6:clients7:forever'));
    if(index>=4){
      assert.ok(code.length<2000);
      assert.match(decoded,/partialImportT/);
      assert.equal(code,fs.readFileSync(path.join(__dirname,'../presets/Forever-Thumb-v18-part'+(index-3)+'.txt'),'utf8'));
      continue;
    }
    assert.doesNotMatch(decoded,/partialImport|blizzSkinGlobals|fullExport|abSpells|clickCast/);
    for(const suffix of 'ActionBars Nameplates UnitFrames CooldownManager ResourceBars RaidFrames AuraBuffReminders QoL DragonRiding Bags Friends MythicTimer QuestTracker Minimap DamageMeters Chat DataBars Quickdraw'.split(' ')){
      assert.ok(decoded.includes('EllesmereUI'+suffix+'{'),suffix);
    }
    assert.ok(decoded.includes(index===2?'chatSize{Ks1:wn344;Ks1:hn142;':'chatSize{Ks1:wn380;Ks1:hn158;'));
    assert.doesNotMatch(decoded,/showKeybindT|hideKeybindF/);
    if(index)for(const size of [36,32])assert.ok(decoded.includes((index===2?'enabledF':'enabledT')+'Ks8:iconSizen'+size+';'));
    assert.ok(decoded.includes('visibilitys9:in_combat'));
    if(index<2)assert.ok(decoded.includes('xn-94;Ks1:yn-108;'));
    if(index<2)assert.ok(decoded.includes('xn-94;Ks1:yn-139;'));
    assert.equal((decoded.match(/showPortraitF/g)||[]).length,4);
    for(const value of ['pabEditModeSeededT','showAllDebuffsT','remindersEnabledF',...(index===2?[]:['showAllBuffsT','iconsPerRown5;','iconsPerRown6;']),'customMaxHeightn174;',index===2?'idleFadeEnabledT':'idleFadeEnabledF',index===2?'mapSizen188;':'mapSizen168;',...(index===2?[]:['bgRn0.145;','bgGn0.21;','bgBn0.23;']),'styles6:modern',...(index>=2?['chatFontSizen14;','tabFontSizen14;','editBoxFontSizen14;','objectiveFontSizen14;','titleFontSizen14;','customZoneFontSizen14;','headerFontSizen14;','lineAlphan0;','showTopLineF']:['chatFontSizen20;','bgAlphan0.79;','objectiveFontSizen17;','titleFontSizen19;']),...(index>=2?['buttonWidthn40;','healthBarOpacityn84;','iconShapes6:circle','customFillColor{']:['buttonWidthn44;','xn94;Ks1:yn-108;'])])assert.ok(decoded.includes(value),value);
    const variant=['Visible-v6','Minimal-v6','Thumb-v18','Thumb-v11'][index];
    assert.equal(code,fs.readFileSync(path.join(__dirname,'../presets/Forever-'+variant+'.txt'),'utf8'));
    if(index===2){
      const addon=name=>decoded.split('EllesmereUI'+name+'{')[1].split('EllesmereUI')[0];
      assert.ok(addon('Minimap').includes('clockOffsetYn-24;'));
      assert.ok(addon('QuestTracker').includes('customWidthn238;'));
      assert.ok(addon('DataBars').includes('lengthn344;'));
      assert.ok(addon('Chat').includes('idleFadeStrengthn30;'));
      assert.equal((addon('CooldownManager').match(/barVisibilitys5:never/g)||[]).length,3);
      assert.ok(addon('Minimap').includes('xn-102;Ks1:yn-106;'));
      assert.ok(addon('QuestTracker').includes('xn-202;Ks1:yn-10;'));
      const auras=addon('UnitFrames').split('playerAuraBars{')[1];
      const buffs=auras.split('defaultBuffs{')[1].split('debuffsPos{')[0];
      const debuffs=auras.split('defaultDebuffs{')[1].split('customBuffBars{')[0];
      for(const bar of [buffs,debuffs])for(const field of ['iconShapes6:circle','durationTextSizen14;','stackTextSizen12;','stackPositions11:BOTTOMRIGHT','iconsPerRown4;'])assert.ok(bar.includes(field),field);
      for(const field of ['iconSizen22;','maxTotaln12;','hasDurationT','showAllBuffsF','sortMethods10:Expiration','blacklist{Kn12966;TKn12880;T}'])assert.ok(buffs.includes(field),field);
      for(const field of ['iconSizen26;','maxTotaln16;','showAllDebuffsT','hasDurationF'])assert.ok(debuffs.includes(field),field);
      assert.ok(auras.includes('spells{n12966;n12880;}'));
      assert.ok(auras.includes('xn214;Ks1:yn22;'));
      for(const field of ['shapes6:circle','foreverBorders6:circle','borderSizen1;','btnBackgroundsF','clockModes6:inside','clockPositions3:top','locationModes6:inside','mapSizen188;','borderColor{Ks1:rn0.82;Ks1:gn0.83;Ks1:bn0.84;'])assert.ok(addon('Minimap').includes(field),field);
      for(const field of ['visibilitys9:in_combat','foreverBorders4:slim','bgAlphan0.22;','hdrBgAlphan0.06;','windowBorderSizen0;','barFillAlphan0.81;','showClassColorF','hdrTextUseAccentF','leftFontSizen12;','rightFontSizen12;'])assert.ok(addon('DamageMeters').includes(field),field);
    }
    if(index===2)for(const bar of ['BagBar','MicroBar']){
      const fields=decoded.split(':'+bar+'{')[1].split('}')[0];
      for(const field of ['barVisibilitys5:never','alwaysHiddenT','clickThroughT','mouseoverEnabledF'])assert.ok(fields.includes(field));
    }
    if(index>=2){
      for(const mod of ['Chat','QuestTracker']){
        const panel=decoded.split('EllesmereUI'+mod+'{')[1].split('EllesmereUI')[0];
        for(const prop of [...(index===2?['bgRn0.15;','bgGn0.16;','bgBn0.17;']:['bgRn0.13;','bgGn0.19;','bgBn0.2;']),'bgGradientEnabledF',...(mod==='Chat'?['bgAlphan0.22;','panelBorderOpacityn0;',index===2?'idleFadeEnabledT':'idleFadeEnabledF']:[index===2?'bgAlphan0.12;':'bgAlphan0;','bgBorderSizen0;','showTopLineF','customScrollbars5:hover'])])assert.ok(panel.includes(prop),mod+' '+prop);
      }
      for(const [name,x,y] of [['player',-94,130],['target',94,130],['targettarget',94,166],['pet',-94,166],['focus',-250,151],['StanceBar',-276,40],['PetBar',-254,102],['cooldowns',0,60],['utility',0,22],['unlockPos',-94,100],['unlockPos',94,100],['unlockPos',-94,86]]){
        assert.ok(decoded.includes(name+'{Ks5:points6:CENTERKs8:relPoints6:BOTTOMKs1:xn'+x+';Ks1:yn'+y+';'),name);
      }
      const main=decoded.split('Ks7:MainBar{')[1].split('Ks4:Bar2{')[0];
      for(const setting of ['buttonWidthn62;','buttonHeightn62;','buttonPaddingn4;',index===2?'numRowsn2;':'numRowsn3;',index===2?'overrideNumRowsn2;':'overrideNumRowsn3;','overrideNumIconsn12;','buttonShapes6:circle','clickThroughF','alwaysShowButtonsF','hideKeybindT','hideMacroTextT','cooldownFontSizen22;',index===2?'iconOrders11:BOTTOMRIGHT':'iconOrders7:TOPLEFT','barVisibilitys6:always'])assert.ok(main.includes(setting),setting);
      assert.ok(decoded.includes(index===2?'MainBar{Ks5:points6:CENTERKs8:relPoints6:BOTTOMKs1:xn410;Ks1:yn118;':'MainBar{Ks5:points6:CENTERKs8:relPoints5:RIGHTKs1:xn-342;Ks1:yn-64;'));
      const consumables=decoded.split('Ks4:Bar2{')[1].split('Ks4:Bar3{')[0];
      for(const setting of ['enabledT','buttonWidthn54;','buttonHeightn54;','buttonPaddingn12;','numIconsn2;','overrideNumIconsn2;',index===2?'numRowsn2;':'numRowsn1;',index===2?'overrideNumRowsn2;':'overrideNumRowsn1;','barVisibilitys6:always','alwaysHiddenF','clickThroughF',index===2?'alwaysShowButtonsF':'alwaysShowButtonsT','buttonShapes6:circle','hideKeybindT','hideMacroTextT','countFontSizen16;','cooldownFontSizen20;','iconOrders7:TOPLEFT'])assert.ok(consumables.includes(setting),setting);
      assert.ok(decoded.includes(index===2?'Bar2{Ks5:points6:CENTERKs8:relPoints6:BOTTOMKs1:xn470;Ks1:yn303;':'Bar2{Ks5:points6:CENTERKs8:relPoints11:BOTTOMRIGHTKs1:xn-418;Ks1:yn82;'));
      if(index===2){
        const third=decoded.split('Ks4:Bar3{')[1].split('Ks4:Bar4{')[0];
        for(const prop of ['barVisibilitys13:out_of_combat','numIconsn4;','alwaysShowButtonsF','combatHideEnabledT'])assert.ok(third.includes(prop),prop);
      }
      for(let n=index===2?4:3;n<=10;n++)assert.ok(decoded.split('Ks'+('Bar'+n).length+':Bar'+n+'{')[1].split('}')[0].includes('barVisibilitys5:never'));
    }
    if(index===0){
      // Reserve Blizzard's bottom strip and keep the stance button off the player.
      for(const [bar,x,y] of [['MainBar',0,78],['Bar2',0,109],['Bar3',0,140],['StanceBar',-258,88],['PetBar',-258,148]]){
        assert.ok(decoded.includes(bar+'{Ks5:points6:CENTERKs8:relPoints6:BOTTOMKs1:xn'+x+';Ks1:yn'+y+';'),bar);
      }
      assert.ok(decoded.includes('chatPosition{Ks5:points7:TOPLEFTKs8:relPoints7:TOPLEFTKs1:xn96;Ks1:yn-32;'));
      assert.ok(decoded.includes('savedPos{Ks5:points7:TOPLEFTKs8:relPoints7:TOPLEFTKs1:xn46;Ks1:yn-234;'));
    }
    assert.ok(decoded.includes('Ks6:cursor{'));
    assert.ok(decoded.includes('Ks14:windowSkinLooks7:forever'));
    assert.ok(decoded.includes('Ks7:MainBar{Ks7:enabledT'));
    assert.ok(decoded.includes('Ks13:barVisibilitys'+(index===1?'5:neverKs12:alwaysHiddenT':'6:alwaysKs12:alwaysHiddenF')));
  }
});
