const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),site=path.join(root,'dist','companion');
const release=JSON.parse(fs.readFileSync(path.join(site,'release.json'),'utf8'));
assert.equal(release.channel,'stable','Only the stable build may be published');
function publish(original,dir,base,expectedVersion){
const block=original.match(/^\/\/ ==UserScript==[\s\S]*?^\/\/ ==\/UserScript==/m);
assert.ok(block,'Missing userscript metadata');
assert.equal(block[0].match(/^\/\/\s*@version\s+(\d+\.\d+\.\d+)\s*$/m)?.[1],expectedVersion);fs.mkdirSync(dir,{recursive:true});
const lines=block[0].split(/\r?\n/).filter(line=>!/^\/\/\s+@(updateURL|downloadURL)\b/.test(line));
lines.splice(lines.length-1,0,'// @updateURL    '+base+'Cloud-Touch.meta.js','// @downloadURL  '+base+'Cloud-Touch.user.js');
const metadata=lines.join('\n');
const script=original.slice(0,block.index)+metadata+original.slice(block.index+block[0].length);
assert.equal(script.slice(block.index+metadata.length),original.slice(block.index+block[0].length),'Gameplay body must remain unchanged');
fs.writeFileSync(path.join(dir,'Cloud-Touch.meta.js'),metadata+'\n');
fs.writeFileSync(path.join(dir,'Cloud-Touch.user.js'),script);
require('node:child_process').execFileSync(process.execPath,['--check',path.join(dir,'Cloud-Touch.user.js')],{stdio:'inherit'});

}
const base='https://aborisovny-ctrl.github.io/Cloudtouch/';
publish(fs.readFileSync(path.join(root,'dist','script','Cloud-Touch.user.js'),'utf8'),site,base,release.scriptVersion);
publish(fs.readFileSync(path.join(root,'preview','Cloud-Touch.user.js'),'utf8'),path.join(site,'preview'),base+'preview/',release.previewVersion);
