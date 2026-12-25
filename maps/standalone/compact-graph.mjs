// Compact, prevalidated graph representation for bounded Worker memory.
// The original router builds permissions/restrictions at release time; this
// adapter exposes exactly the same segments, directed edges and turn rules.
export function packGraph(graph) {
  const nodes=[...graph.nodes.values()], ni=new Map(nodes.map((n,i)=>[n.id,i]));
  const ways=[], wi=new Map(), rates=[], ri=new Map();
  for(const e of graph.edges) if(!wi.has(e.way)){wi.set(e.way,ways.length);ways.push([e.way,e.name,e.roadType,e.roundabout]);}
  const N=nodes.length,S=graph.segments.length,E=graph.edges.length;
  const buffer=new ArrayBuffer(N*24+S*24+E*20+(N+1)*4+E*4);
  let off=0;
  const nd=new Float64Array(buffer,off,N*3);off+=nd.byteLength;
  const lengths=new Float64Array(buffer,off,S);off+=lengths.byteLength;
  const sd=new Uint32Array(buffer,off,S*4);off+=sd.byteLength;
  const ed=new Uint32Array(buffer,off,E*5);off+=ed.byteLength;
  const adj=new Uint32Array(buffer,off,N+1);off+=adj.byteLength;
  const refs=new Uint32Array(buffer,off,E);
  nodes.forEach((n,i)=>nd.set([n.id,n.lat,n.lon],i*3));
  graph.segments.forEach((s,i)=>{sd.set([ni.get(s.a.id),ni.get(s.b.id),s.edges[0].id,s.edges.length],i*4);lengths[i]=s.length});
  graph.edges.forEach((e,i)=>{const rate=e.seconds/e.length;if(!ri.has(rate)){ri.set(rate,rates.length);rates.push(rate)}ed.set([e.segment,wi.get(e.way),ni.get(e.from),ni.get(e.to),ri.get(rate)],i*5)});
  let k=0;nodes.forEach((n,i)=>{adj[i]=k;for(const e of graph.adj.get(n.id)||[])refs[k++]=e.id});adj[N]=k;
  if(k!==E)throw Error("Invalid edge index");
  return {buffer,meta:{N,S,E,ways,rates,profile:graph.profile,source:graph.source,rules:[...graph.rules]}};
}
export function openCompactGraph(buffer,meta,closures=[],traffic=[]) {
  const {N,S,E,ways,rates,profile,source}=meta;
  if(buffer.byteLength!==N*24+S*24+E*20+(N+1)*4+E*4)throw Error("Invalid compiled graph");
  let off=0;
  const nd=new Float64Array(buffer,off,N*3);off+=nd.byteLength;
  const lengths=new Float64Array(buffer,off,S);off+=lengths.byteLength;
  const sd=new Uint32Array(buffer,off,S*4);off+=sd.byteLength;
  const ed=new Uint32Array(buffer,off,E*5);off+=ed.byteLength;
  const adj=new Uint32Array(buffer,off,N+1);off+=adj.byteLength;
  const refs=new Uint32Array(buffer,off,E), ids=new Map();
  for(let i=0;i<N;i++)ids.set(nd[i*3],i);
  const closed=new Set(closures.map(c=>c.segmentKey)), fresh=new Map(traffic.map(t=>[t.directedKey,t]));
  const node=i=>({id:nd[i*3],lat:nd[i*3+1],lon:nd[i*3+2]});
  const edge=i=>{
    const [way,name,roadType,roundabout]=ways[ed[5*i+1]],segment=ed[5*i],from=nd[ed[5*i+2]*3],to=nd[ed[5*i+3]*3];
    if(closed.has(way+":"+Math.min(from,to)+":"+Math.max(from,to)))return null;
    const length=lengths[segment],base=length*rates[ed[5*i+4]],t=fresh.get(profile+":"+way+":"+from+":"+to);
    const speed=length/base*3.6;
    const seconds=t?length/(Math.max(Math.min(2,speed),Math.min(speed,t.speedKph))/3.6):base;
    return {id:i,segment,way,from,to,forward:ed[5*i+2]===sd[segment*4],length,seconds,name,roundabout,roadType};
  };
  const segment=i=>{
    const a=node(sd[4*i]),b=node(sd[4*i+1]),first=sd[4*i+2],count=sd[4*i+3],edges=[];
    for(let j=first;j<first+count;j++){const e=edge(j);if(e)edges.push(e)}
    return {id:i,a,b,length:lengths[i],edges};
  };
  // Scan cheap numeric bounds first; only allocate actual candidates within
  // the router's 60 m snap radius (0.001 degrees is a conservative Mati bound).
  function* snapCandidates(p){
    for(let i=0;i<S;i++){
      const a=sd[i*4]*3,b=sd[i*4+1]*3;
      if(p.lat<Math.min(nd[a+1],nd[b+1])-.001||p.lat>Math.max(nd[a+1],nd[b+1])+.001||
        p.lon<Math.min(nd[a+2],nd[b+2])-.001||p.lon>Math.max(nd[a+2],nd[b+2])+.001)continue;
      yield segment(i);
    }
  }
  return {profile,source,rules:new Map(meta.rules),snapCandidates,
    nodes:{get:id=>{const i=ids.get(id);return i===undefined?undefined:node(i)}},
    adj:{get:id=>{const i=ids.get(id);if(i===undefined)return [];const list=[];for(let j=adj[i];j<adj[i+1];j++){const e=edge(refs[j]);if(e)list.push(e)}return list;}}};
}
