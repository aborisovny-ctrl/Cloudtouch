export const profiles = Object.freeze(['wow','cyberpunk','cyberdrive','wowretail']);
const archivedProfiles=['starfield','witcher','standard'];
const knownProfiles=[...profiles,...archivedProfiles];
export const initial = () => ({schema:1,profile:'wow',layoutProfile:'wow',installed:'',notes:{},layouts:{}});
export function parseVersion(v){if(typeof v!=='string'||!/^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}$/.test(v))return null;return v.split('.').map(Number);}
export function compareVersions(a,b){const x=parseVersion(a),y=parseVersion(b);if(!x||!y)return null;for(let i=0;i<3;i++)if(x[i]!==y[i])return Math.sign(x[i]-y[i]);return 0;}
export function validateBackup(value){if(!value||value.schema!==1||!knownProfiles.includes(value.profile)||typeof value.installed!=='string'||(value.installed!==''&&!parseVersion(value.installed))||!value.notes||typeof value.notes!=='object'||Array.isArray(value.notes))throw new Error('Invalid companion backup');const notes={};for(const k of knownProfiles){if(Object.hasOwn(value.notes,k)){if(typeof value.notes[k]!=='string'||value.notes[k].length>12000)throw new Error('Invalid notes');notes[k]=value.notes[k];}}return {schema:1,profile:profiles.includes(value.profile)?value.profile:'wow',layoutProfile:profiles.includes(value.layoutProfile)?value.layoutProfile:(profiles.includes(value.profile)?value.profile:'wowretail'),installed:value.installed,notes,layouts:validateLayouts(value.layouts)};}
export function validateRelease(value){if(!value||!parseVersion(value.scriptVersion)||!['stable','preview'].includes(value.channel)||typeof value.commit!=='string'||!/^[a-f0-9]{40}$/.test(value.commit)||!parseVersion(value.appVersion))throw new Error('Invalid release manifest');const result={scriptVersion:value.scriptVersion,channel:value.channel,commit:value.commit,appVersion:value.appVersion};if(value.previewVersion!==undefined){if(!parseVersion(value.previewVersion)||compareVersions(value.previewVersion,value.scriptVersion)<=0)throw new Error('Invalid preview version');result.previewVersion=value.previewVersion;}return result;}

export function validateScriptDownload(source,expectedVersion,installed=''){if(typeof source!=='string'||source.length>2*1024*1024)throw Error('Invalid or oversized script');const match=source.match(/^\uFEFF?\/\/ ==UserScript==\r?\n([\s\S]*?)^\/\/ ==\/UserScript==\s*$/m);if(!match)throw Error('Missing userscript header');const version=match[1].match(/^\/\/\s*@version\s+([\d.]+)\s*$/m)?.[1];if(!/^\/\/\s*@namespace\s+local\.wow\.touch\s*$/m.test(match[1])||!parseVersion(version))throw Error('Not a Cloud Touch script');if(expectedVersion&&version!==expectedVersion)throw Error('Published version changed; check updates again');if(parseVersion(installed)&&compareVersions(version,installed)<0)throw Error('Download would downgrade your recorded version');return version;}

export const layoutCatalog = {"wow":[{"id":"move","label":"Movement","x":11,"y":79,"w":88,"extra":false},{"id":"look","label":"Camera","x":80,"y":55,"w":88,"extra":false},{"id":"jump","label":"Jump","x":76,"y":76,"w":44,"extra":false},{"id":"interact","label":"Interact","x":88,"y":65,"w":46,"extra":false},{"id":"autorun","label":"Auto-run","x":20,"y":65,"w":32,"extra":false}],"cyberpunk":[{"id":"move","label":"Movement","x":11,"y":79,"w":88,"extra":false},{"id":"look","label":"Camera","x":63,"y":53,"w":80,"extra":false},{"id":"cp_aim","label":"Aim / block / LT","x":75.73,"y":54.71,"w":49,"extra":false},{"id":"cp_jump","label":"Jump / A","x":92,"y":84,"w":44,"extra":false},{"id":"cp_use","label":"Interact / reload / X","x":92,"y":58,"w":44,"extra":false},{"id":"cp_dash","label":"Dodge / dash / B","x":82,"y":84,"w":44,"extra":false},{"id":"cp_crouch","label":"Crouch / RS","x":72,"y":90,"w":39,"extra":false},{"id":"cp_sprint","label":"Sprint / LS","x":62,"y":90,"w":34,"extra":false},{"id":"cp_scan","label":"Hacking / scanner toggle / LB","x":77.44,"y":6,"w":44,"extra":false},{"id":"cp_gadget","label":"Combat gadget / RB","x":92.37,"y":21.89,"w":44,"extra":false},{"id":"cp_weapon","label":"Weapon / quick access / Y","x":92.24,"y":39.42,"w":41,"extra":false},{"id":"cp_heal","label":"Use item / D-pad up","x":21.83,"y":44.58,"w":42,"extra":false},{"id":"cp_menu","label":"Pause / Menu","x":69.77,"y":6,"w":36,"extra":false},{"id":"cp_view","label":"Game menu / View","x":32.4,"y":6,"w":36,"extra":false},{"id":"cp_down","label":"Dialogue down / phone (hold)","x":16.35,"y":56.08,"w":37,"extra":true},{"id":"cp_left","label":"D-pad left / radio","x":9.94,"y":45.21,"w":37,"extra":true},{"id":"cp_right","label":"Call vehicle / garage (hold)","x":14.49,"y":32.49,"w":37,"extra":true}],"cyberdrive":[{"id":"move","label":"Movement","x":14.34,"y":75.9,"w":88,"extra":false},{"id":"look","label":"Camera","x":63,"y":53,"w":80,"extra":false},{"id":"cd_combined","label":"Gas / brake / reverse slider","x":78,"y":86,"w":72,"extra":false},{"id":"cd_handbrake","label":"Handbrake / A","x":94,"y":49,"w":44,"extra":false},{"id":"cd_exit","label":"Exit vehicle (hold) / B","x":84.81,"y":62.76,"w":42,"extra":false},{"id":"cd_horn","label":"Horn / reload / X","x":93.59,"y":14.77,"w":40,"extra":true},{"id":"cd_weapon","label":"Weapon / Y","x":82,"y":23,"w":40,"extra":true},{"id":"cd_scan","label":"Scanner / aim in vehicle combat / LB","x":8,"y":35,"w":44,"extra":true},{"id":"cd_radio","label":"Radio / fire in vehicle combat / RB","x":94.04,"y":31.76,"w":40,"extra":true},{"id":"cd_resetcam","label":"Reset camera / LS","x":23,"y":56,"w":39,"extra":true},{"id":"cd_reversecam","label":"Reverse camera / RS","x":23,"y":84,"w":39,"extra":true},{"id":"cd_view","label":"Game menu / View","x":30.94,"y":6,"w":36,"extra":false},{"id":"cd_menu","label":"Pause / Menu","x":69,"y":6,"w":36,"extra":false},{"id":"cd_camera","label":"Switch camera / D-pad right","x":93.23,"y":67.91,"w":40,"extra":false},{"id":"cd_up","label":"D-pad up","x":42,"y":40,"w":37,"extra":true},{"id":"cd_down","label":"D-pad down","x":42,"y":72,"w":37,"extra":true},{"id":"cd_left","label":"D-pad left","x":35,"y":56,"w":37,"extra":true}]};
layoutCatalog.wowretail = layoutCatalog.wow.map(row=>({...row}));
export function validateLayouts(value){const out={};if(!value||typeof value!=='object')return out;for(const p of profiles){const row=value[p];if(!row||typeof row.revision!=='string'||!/^\d{1,16}$/.test(row.revision)||!row.controls||typeof row.controls!=='object')continue;const controls={};for(const {id} of layoutCatalog[p]){const v=row.controls[id];if(!v||typeof v!=='object')continue;const entry={};if(Array.isArray(v.position)&&v.position.length===2&&v.position.every(Number.isFinite)&&v.position[0]>=3&&v.position[0]<=97&&v.position[1]>=6&&v.position[1]<=94)entry.position=v.position.slice();if(typeof v.scale==='number'&&Number.isFinite(v.scale)&&v.scale>=.6&&v.scale<=1.6)entry.scale=v.scale;if(Object.keys(entry).length)controls[id]=entry;}if(Object.keys(controls).length)out[p]={revision:row.revision,controls};}return out;}
export function embedLayouts(source,layouts){const clean=validateLayouts(layouts);if(!Object.keys(clean).length)return source;const marker='const companionLayout = null; // CLOUD_TOUCH_LAYOUT_PAYLOAD';if(source.split(marker).length!==2)throw Error('Update Cloud Touch to a layout-compatible script first.');return source.replace(marker,'const companionLayout = '+JSON.stringify(clean)+'; // CLOUD_TOUCH_LAYOUT_PAYLOAD');}
export function safariLaunchURL(standalone,ios){return standalone&&ios?'x-safari-https://play.geforcenow.com/':'https://play.geforcenow.com/';}

// The user's WoW action bars are in the game. The preset only places the four
// existing overlay controls and does not alter camera mode or binding settings.
export const wowRightThumb = Object.freeze({
  move:{position:[11,78],scale:1.12},
  jump:{position:[94,77],scale:1.1},
  interact:{position:[94,57],scale:1.05},
  autorun:{position:[82,47],scale:.9}
});
export function applyWowPreset(layouts, profile, revision){
  if(!['wow','wowretail'].includes(profile)||typeof revision!=='string'||!/^\d{1,16}$/.test(revision))throw Error('Invalid WoW preset target');
  const current=validateLayouts(layouts);
  const previous=current[profile];
  if(previous&&BigInt(revision)<=BigInt(previous.revision))throw Error('Old layout revision');
  const patch=Object.fromEntries(Object.entries(wowRightThumb).map(([id,v])=>[id,{position:[...v.position],scale:v.scale}]));
  return validateLayouts({...current,[profile]:{revision,controls:{...previous?.controls,...patch}}});
}
// Approximate overlay geometry only. Values are normalized to screen height;
// correct for the selected aspect ratio and clamp to the board edges.
export function previewGeometry(rows,controls,aspect,showOptional=false){
  if(!Number.isFinite(aspect)||aspect<1.6||aspect>3)throw Error('Invalid preview aspect');
  const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
  return rows.map(row=>{
    const entry=controls?.[row.id]||{}, scale=Number.isFinite(entry.scale)?clamp(entry.scale,.6,1.6):1;
    const optional=row.id==='look'||!!row.extra;
    let h=(row.id==='move'||row.id==='look'?22:12)*scale, w=h/aspect;
    if(row.id==='cd_combined'){h=36*scale;w=18*scale/aspect;}
    const pos=entry.position||[row.x,row.y],x=clamp(pos[0],w/2,100-w/2),y=clamp(pos[1],h/2,100-h/2);
    return {id:row.id,x,y,w,h,optional,hidden:optional&&!showOptional};
  });
}
export function previewOverlaps(geometry){
  const visible=geometry.filter(v=>!v.hidden);
  const pairs=[];
  visible.forEach((a,i)=>visible.slice(i+1).forEach(b=>{
    if(Math.abs(a.x-b.x)<(a.w+b.w)/2&&Math.abs(a.y-b.y)<(a.h+b.h)/2)pairs.push([a.id,b.id]);
  }));
  return pairs;
}
