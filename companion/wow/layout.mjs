// EUI Forever stores a raw DEFLATE stream with the low six bits first.
const alphabet='abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789()';
const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
const order=Symbol('field order');
function check(ok){if(!ok)throw Error('Invalid EUI profile data');}
function read(bytes){
  let i=0;
  function number(end){
    const stop=bytes.indexOf(end,i);check(stop>i&&stop-i<32);
    const v=Number(decoder.decode(bytes.subarray(i,stop)));i=stop+1;
    check(Number.isFinite(v));return v;
  }
  function item(depth){
    check(depth<48&&i<bytes.length);
    const type=bytes[i++];
    if(type===123){
      const table=Object.create(null),fields=table[order]=[];
      while(bytes[i]!==125){
        const explicit=bytes[i]===75;
        if(explicit)i++;
        const key=explicit?item(depth+1):fields.length+1;
        check((typeof key==='string'||Number.isSafeInteger(key))&&!Object.hasOwn(table,key));
        fields.push({key,explicit});table[key]=item(depth+1);
      }
      i++;return table;
    }
    if(type===115){
      const n=number(58);check(Number.isInteger(n)&&n>=0&&i+n<=bytes.length);
      const str=decoder.decode(bytes.subarray(i,i+n));i+=n;return str;
    }
    if(type===110)return number(59);
    check(type===84||type===70);return type===84;
  }
  const obj=item(0);check(i===bytes.length);return obj;
}
function serialize(v){
  if(typeof v==='string')return 's'+encoder.encode(v).length+':'+v;
  if(typeof v==='number'){check(Number.isFinite(v));return 'n'+v+';';}
  if(typeof v==='boolean')return v?'T':'F';
  const fields=v[order]||Object.keys(v).map(key=>({key,explicit:true}));
  return '{'+fields.map(({key,explicit})=>(explicit?'K'+serialize(key):'')+serialize(v[key])).join('')+'}';
}
async function transform(bytes,stream){
  const result=new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(result).arrayBuffer());
}
export async function unpack(code){
  check(/^!EUI_[a-zA-Z0-9()]+$/.test(code)&&code.length<2000);
  const raw=[];let n=0,b=0;
  for(const c of code.slice(5)){
    n|=alphabet.indexOf(c)<<b;b+=6;
    if(b>=8){raw.push(n&255);n>>>=8;b-=8;}
  }
  check(!n&&b<6);
  const obj=read(await transform(new Uint8Array(raw),new DecompressionStream('deflate-raw')));
  check(obj.client==='forever'&&obj.version===3&&obj.type==='full'&&obj.data?.partialImport===true);
  const names=Object.keys(obj.data.addons);
  check(names.length&&names.every(k=>k.startsWith('EllesmereUI')&&obj.data.addons[k]?.[order]));
  return obj;
}
async function pack(obj){
  const plain=serialize(obj);
  const bytes=await transform(encoder.encode(plain),new CompressionStream('deflate-raw'));
  let n=0,b=0,s='!EUI_';
  for(const c of bytes){
    n|=c<<b;b+=8;
    while(b>=6){s+=alphabet[n&63];n>>>=6;b-=6;}
  }
  if(b)s+=alphabet[n&63];
  if(s.length>=2000)return null;
  check(serialize(await unpack(s))===plain);return s;
}
// A moved frame can push an import past the stream clipboard limit.
// Split only between complete addon records. Apply shared options once, last.
async function encodePart(obj){
  const single=await pack(obj);if(single)return [single];
  const entries=Object.entries(obj.data.addons);
  check(entries.length>1);
  const mid=Math.floor(entries.length/2);
  const first={...obj,data:{partialImport:true,overridesExcluded:obj.data.overridesExcluded,addons:Object.fromEntries(entries.slice(0,mid))}};
  const last={...obj,data:{...obj.data,addons:Object.fromEntries(entries.slice(mid))}};
  delete last.data[order];
  return [...await encodePart(first),...await encodePart(last)];
}
export async function digest(bytes){
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
}
export async function verify(bytes,release){
  if(await digest(bytes)!==release.sha256)throw Error('Checksum mismatch. Download blocked.');
  const source=decoder.decode(bytes);
  check(source.includes('local.cloudtouch.forever')&&source.match(/^\/\/\s*@version\s+([\d.]+)\s*$/m)?.[1]===release.version);
  return source;
}
export async function preset(source){
  const codes=source.match(/!EUI_[a-zA-Z0-9()]+/g)||[];
  check(codes.length===4||codes.length===5);
  const parts=await Promise.all(codes.map(unpack));
  const owners={},mods={};
  parts.forEach((part,i)=>{
    for(const [name,v] of Object.entries(part.data.addons)){
      const k=name.slice('EllesmereUI'.length);check(!mods[k]);owners[k]=i;mods[k]=v;
    }
  });
  check(Object.keys(mods).length===(mods.DamageMeters?18:17));
  const frames=[];
  function add(id,name,module,pos,w,h,follow=[]){
    const baseX=pos.relPoint==='TOPLEFT'?0:['TOPRIGHT','BOTTOMRIGHT'].includes(pos.relPoint)?1360:680;
    const baseY=pos.relPoint.startsWith('BOTTOM')?640:0;
    const x=baseX+pos.x+(pos.point==='TOPLEFT'?w/2:pos.point==='TOPRIGHT'?-w/2:0);
    const y=baseY-pos.y+(pos.point==='CENTER'?0:h/2);
    check([x,y,w,h].every(Number.isFinite)&&w>0&&h>0);
    const part=owners[module];
    function find(node,ref){
      if(node===ref)return [];
      if(!node||typeof node!=='object')return;
      for(const k of Object.keys(node)){
        const path=find(node[k],ref);if(path)return [k,...path];
      }
    }
    const paths=[pos,...follow].map(ref=>find(parts[part],ref));
    check(paths.every(Boolean));
    frames.push({id,name,part,pos,w,h,x,y,follow,paths});
  }
  const chat=mods.Chat.chat,qt=mods.QuestTracker.questTracker,mm=mods.Minimap.minimap;
  const dm=mods.DamageMeters?.dm.windows[1],xp=mods.DataBars.bars[1],uf=mods.UnitFrames;
  add('chat','Chat','Chat',chat.chatPosition,chat.chatSize.w,chat.chatSize.h);
  if(xp.visibility==='never'&&mods.ActionBars.bars.XPBar?.barVisibility==='always'){
    const nativeXP=mods.ActionBars.bars.XPBar;
    add('xp','XP','ActionBars',mods.ActionBars.barPositions.XPBar,nativeXP.width,nativeXP.height);
  }else add('xp','XP','DataBars',xp.savedPos,xp.orientation==='V'?xp.thickness:xp.length,xp.orientation==='V'?xp.length:xp.thickness);
  if(dm)add('meter','DPS','DamageMeters',dm.position,dm.width,dm.height);
  add('quests','Quests','QuestTracker',qt.customPos,qt.customWidth,qt.customMaxHeight,[qt.position]);
  add('map','Map','Minimap',mm.position,mm.mapSize,mm.mapSize);
  const buffs=uf.playerAuraBars.defaultBuffs;
  add('buffs','Buffs','UnitFrames',uf.playerAuraBars.buffsPos,buffs.iconsPerRow*(buffs.iconSize+buffs.padding)-buffs.padding,buffs.iconSize);
  for(const id of ['player','target'])add(id,id==='player'?'Player':'Target','UnitFrames',uf.positions[id],uf[id].frameWidth,uf[id].healthHeight);
  for(const [id,name] of [['primary','Power'],['castBar','Cast'],['swingTimer','Swing']]){
    const bar=mods.ResourceBars[id];
    add(id,name,'ResourceBars',bar.unlockPos,bar.width,bar.height);
  }
  for(const [id,name] of [['MainBar','Actions'],['Bar2','Items'],['Bar3','Utility'],['StanceBar','Stance']]){
    const bar=mods.ActionBars.bars[id],rows=bar.overrideNumRows||bar.numRows;
    const cols=id==='StanceBar'?1:Math.ceil((bar.overrideNumIcons||bar.numIcons)/rows);
    add(id,name,'ActionBars',mods.ActionBars.barPositions[id],cols*(bar.buttonWidth+bar.buttonPadding)-bar.buttonPadding,rows*(bar.buttonHeight+bar.buttonPadding)-bar.buttonPadding);
  }
  const grouping=parts.map(p=>Object.keys(p.data.addons).sort().join(',')).join('|');
  return {codes,frames,grouping};
}
export function place(f,x,y){
  return [Math.max(Math.ceil(f.w/2-f.x),Math.min(Math.floor(1360-f.w/2-f.x),Math.round(x-f.x))),
          Math.max(Math.ceil(f.h/2-f.y),Math.min(Math.floor(640-f.h/2-f.y),Math.round(y-f.y)))];
}
export async function generate(model,offsets){
  const dirty=new Map();
  for(const f of model.frames){
    const [dx,dy]=offsets[f.id]||[0,0];if(!dx&&!dy)continue;
    check(Number.isInteger(dx)&&Number.isInteger(dy)&&place(f,f.x+dx,f.y+dy).every((n,i)=>n===[dx,dy][i]));
    if(!dirty.has(f.part))dirty.set(f.part,await unpack(model.codes[f.part]));
    // Locate the corresponding anchor in a fresh copy. Never mutate the base preset.

    const anchors=[f.pos,...f.follow];
    for(const [index,anchor] of anchors.entries()){
      const path=f.paths[index];
      const target=path.reduce((v,k)=>v[k],dirty.get(f.part));
      check(target.x===anchor.x&&target.y===anchor.y);
      target.x+=dx;target.y-=dy;
      const resources=dirty.get(f.part).data.addons.EllesmereUIResourceBars;
      if(resources&&['primary','castBar','swingTimer'].includes(f.id)){
        const anchor=f.id==='primary'?resources.general:resources[f.id];
        anchor.anchorX+=dx;anchor.anchorY-=dy;
      }
    }
  }
  const results=[];
  for(const [i,code] of model.codes.entries()){
    const list=dirty.has(i)?await encodePart(dirty.get(i)):[code];
    for(const [j,value] of list.entries()){
      const profile=await unpack(value);
      results.push({id:String(i+1)+(list.length>1?String.fromCharCode(65+j):''),code:value,
        hash:await digest(encoder.encode(serialize(profile))),modules:Object.keys(profile.data.addons).map(n=>n.slice('EllesmereUI'.length))});
    }
  }
  return results;
}
