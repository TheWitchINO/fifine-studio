// Voice processing parameters only. Monitoring, input IDs and recordings stay out of profiles.
const voiceRanges={
  trim:[-18,18,.5,'Input gain','dB'],
  lowcut:[0,250,5,'Low cut','Hz'],
  gate:[-80,-20,1,'Noise gate','dB'],
  threshold:[-48,0,1,'Threshold','dB'],
  ratio:[1,10,.5,'Ratio','×'],
  attack:[1,80,1,'Attack','ms'],
  release:[30,600,10,'Release','ms'],
  deess:[0,12,.5,'De-esser','dB'],
  gain:[-18,18,.5,'Output gain','dB'],
  ceiling:[-12,0,.5,'Limiter','dB']
};
function voiceParameters(data){
  if(typeof data?.eqOn!=='boolean')throw Error('Invalid voice parameters');
  const clean={eqOn:data.eqOn};
  for(const [key,[min,max]] of Object.entries(voiceRanges)){
    if(!Number.isFinite(data[key])||data[key]<min||data[key]>max)throw Error('Invalid voice parameters');
    clean[key]=data[key];
  }
  return clean;
}
// Import into fresh objects. Do not copy device identifiers, paths or hardware commands.
function decodeLibrary(data, existing) {
  function check(valid) {
    if (!valid) throw new Error('Invalid library');
  }
  function list(value, limit) {
    check(Array.isArray(value) && value.length <= limit);
    return value;
  }
  function number(value, min, max, integer=true) {
    check(Number.isFinite(value) && value>=min && value<=max && (!integer || Number.isInteger(value)));
    return value;
  }
  function one(value, values) {
    check(values.includes(value));
    return value;
  }
  function name(value) {
    check(typeof value==='string' && value.trim() && value.length<=512);
    return value.trim();
  }
  function colors(pair) {
    check(list(pair,2).length===2 && pair.every(c=>typeof c==='string' && /^#[a-f0-9]{6}$/i.test(c)));
    return [...pair];
  }
  check(data && [3,4].includes(data.version));
  const taken=new Set(existing);
  const links=new Map();
  const resolve=id=>{
    check(links.has(id) || taken.has(id));
    return links.get(id) || id;
  };
  function scene(s,types) {
    const kind=one(s.kind,types);
    check(typeof s.id==='string' && /^(media|custom)-[a-z0-9_-]{1,120}$/i.test(s.id) && !links.has(s.id));
    const id=taken.has(s.id) ? (kind==='Custom'?'custom-':'media-')+crypto.randomUUID() : s.id;
    links.set(s.id,id);
    const frames=list(s.frames,18000);
    check(frames.length>0);
    for(const frame of frames){
      check(list(frame,126).length===126);
      for(const pixel of frame){
        check(list(pixel,3).length===3);
        for(const n of pixel) number(n,0,255);
      }
    }
    const durations=s.frameDurations ?? frames.map(()=>100);
    check(list(durations,frames.length).length===frames.length);
    for(const ms of durations)number(ms,.01,86400000,false);
    const result={id,kind,frames,frameDurations:durations,name:name(s.name),colors:colors(s.colors)};
    if(s.width && s.height){
      result.width=number(s.width,1,65536);
      result.height=number(s.height,1,65536);
    }
    if(s.createdAt)result.createdAt=number(s.createdAt,1,Number.MAX_SAFE_INTEGER);
    if(s.engine==='native')result.engine='native';
    if(typeof s.poster==='string' && s.poster.length<1000000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(s.poster)) result.poster=s.poster;
    return result;
  }
  function draft(d) {
    function slider(v,lo,hi) {
      check(typeof v==='number'||(typeof v==='string' && /^\d+$/.test(v)));
      return String(number(Number(v),lo,hi));
    }
    return {scene:resolve(d.scene),colors:colors(d.colors),source:one(d.source,['effect','solid','media']),
      brightness:slider(d.brightness,0,100),speed:slider(d.speed,25,400),
      colorMode:one(d.colorMode,['original','tint','gradient']),direction:one(d.direction,['horizontal','vertical','reverse']),
      animationMode:one(d.animationMode,['aurora','comet','scanner','ripple','twinkle','vortex','ambient','static','breathing','rainbow','chase','media','audio','gradient','fireworks']),
      previewLayout:one(d.previewLayout,['auto','wide','source','strip']),loopMode:one(d.loopMode,['loop','pingpong','once']),
      frameRate:number(d.frameRate,10,240),syncDevices:one(d.syncDevices,[true,false]),reactive:one(d.reactive,[true,false]),
      density:number(d.density??45,0,100),spread:number(d.spread??55,0,100),
      layout:one(d.layout,['mirror','span','map'])};
  }
  const eq=bands=>list(bands,10).map(p=>({filter_type:number(p.filter_type,0,2),
    frequency:number(p.frequency,20,20000,false),q:number(p.q,.1,20,false),gain:number(p.gain,-24,24,false)}));
  const scenes=list(data.scenes,10000).map(s=>scene(s,['Custom']));
  const media=list(data.media,10000).map(s=>scene(s,['MP4','GIF']));
  const favorites=list(data.favorites || [],20000).map(resolve);
  const lights=list(data.lights || [],2000).map(p=>({name:name(p.name),draft:draft(p.draft)}));
  const studio=list(data.studio || [],2000).map(p=>{
    check(list(p.levels,3).length===3);
    return {name:name(p.name),draft:draft(p.draft),levels:p.levels.map(v=>number(v,0,100)),
      eq:{Music:eq(p.eq.Music),Mic:eq(p.eq.Mic)},...(p.voice?{voice:voiceParameters(p.voice)}:{})};
  });
  return {scenes,media,studio,lights,favorites};
}
if(typeof module!=='undefined') module.exports={decodeLibrary};
