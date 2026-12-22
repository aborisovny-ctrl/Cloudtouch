const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib'),crypto=require('node:crypto'),cp=require('node:child_process');
const root=path.resolve(__dirname,'..'),out=path.join(root,'dist'),site=path.join(out,'companion'),scripts=path.join(out,'script');
const git=(...args)=>cp.execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
const commit=git('rev-parse','HEAD');const ref=process.env.GITHUB_REF||('refs/heads/'+git('branch','--show-current'));const channel=ref==='refs/heads/main'?'stable':'preview';
const source=fs.readFileSync(path.join(root,'Cloud-Touch.user.js'));const match=source.toString('utf8').match(/^\/\/\s*@version\s+(\d+\.\d+\.\d+)\s*$/m);if(!match)throw Error('No valid userscript version');
const appVersion='0.4.32',scriptVersion=match[1],previewSource=fs.readFileSync(path.join(root,'preview','Cloud-Touch.user.js'),'utf8'),previewMatch=previewSource.match(/^\/\/\s*@version\s+(\d+\.\d+\.\d+)\s*$/m);if(!previewMatch)throw Error('Missing preview version');const previewVersion=previewMatch[1],build={appVersion,scriptVersion,commit,channel,previewVersion};
fs.rmSync(out,{recursive:true,force:true});fs.mkdirSync(site,{recursive:true});fs.mkdirSync(scripts,{recursive:true});fs.cpSync(path.join(root,'companion'),site,{recursive:true});
fs.writeFileSync(path.join(site,'release.json'),JSON.stringify(build,null,2)+'\n');fs.writeFileSync(path.join(site,'build-info.mjs'),'export const build='+JSON.stringify(build)+';\n');
const sw=path.join(site,'sw.js');fs.writeFileSync(sw,fs.readFileSync(sw,'utf8').replace('__BUILD__',commit));
function crc32(buf){let c=0xffffffff;for(const b of buf){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;}
function chunk(type,data){const t=Buffer.from(type),n=Buffer.alloc(4),crc=Buffer.alloc(4);n.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(Buffer.concat([t,data])));return Buffer.concat([n,t,data,crc]);}
function icon(size){const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(size,0);ihdr.writeUInt32BE(size,4);ihdr[8]=8;ihdr[9]=2;const pixels=Buffer.alloc(size*(size*3+1));for(let y=0;y<size;y++)for(let x=0;x<size;x++){const u=x/size,v=y/size;const body=(u>.18&&u<.82&&v>.38&&v<.64)||((u-.26)**2+(v-.57)**2<.12**2)||((u-.74)**2+(v-.57)**2<.12**2);const plus=((Math.abs(u-.33)<.025&&Math.abs(v-.5)<.085)||(Math.abs(v-.5)<.025&&Math.abs(u-.33)<.085));const dot=(u-.66)**2+(v-.48)**2<.026**2||(u-.73)**2+(v-.55)**2<.026**2;const rgb=body?(plus||dot?[20,34,52]:[222,184,117]):[28,44,49];const i=y*(size*3+1)+1+x*3;pixels.set(rgb,i);}return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',zlib.deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);}
for(const size of [192,512])fs.writeFileSync(path.join(site,'icon-'+size+'.png'),icon(size));
fs.writeFileSync(path.join(scripts,'Cloud-Touch.user.js'),source);fs.writeFileSync(path.join(scripts,'build.json'),JSON.stringify({...build,sha256:crypto.createHash('sha256').update(source).digest('hex')},null,2)+'\n');
for(const name of ['app.mjs','core.mjs','sw.js','build-info.mjs'])cp.execFileSync(process.execPath,['--check',path.join(site,name)],{stdio:'inherit'});
console.log('Built private '+channel+' packages: app '+appVersion+', script '+scriptVersion+' ('+commit.slice(0,7)+')');

// Publish byte hashes separately from the downloadable WoW files.
const wowDir=path.join(site,'wow');
function wowRelease(file){
  const bytes=fs.readFileSync(path.join(wowDir,file)),js=bytes.toString('utf8');
  const version=js.match(/^\/\/\s*@version\s+([\d.]+)\s*$/m)?.[1];
  const eui=js.match(/Right-thumb (v\d+) codes/)?.[1];
  if(!version||!eui||!js.includes('local.cloudtouch.forever'))throw Error('Invalid WoW release');
  return {version,eui,file,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
}
const current=wowRelease('Cloud-Touch-WoW.user.js');
const older=fs.readdirSync(path.join(wowDir,'releases')).filter(f=>/^\d+\.\d+\.\d+\.txt$/.test(f)).map(f=>wowRelease('releases/'+f));
fs.writeFileSync(path.join(wowDir,'versions.json'),JSON.stringify({current,older},null,2)+'\n');
