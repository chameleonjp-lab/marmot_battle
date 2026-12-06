import {readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const base = 'public/assets/marmot/';
const glb = readFileSync(base+'marmot-lite.glb');
const sha = createHash('sha256').update(glb).digest('hex');
if (sha !== 'def350995c970fe596bd7bb1a4bfaf16ecfbb41e796e5a62be300c59e93a1a91')
  throw Error('GLB changed: reproject both contact triangles before generating coat');
const j = glb.readUInt32LE(12), doc = JSON.parse(glb.subarray(20,20+j)), bin = 28+j;
const access = i => {
  const a = doc.accessors[i], v = doc.bufferViews[a.bufferView], offset = bin+(v.byteOffset??0)+(a.byteOffset??0);
  const C = {5121:Uint8Array,5123:Uint16Array,5125:Uint32Array,5126:Float32Array}[a.componentType];
  return new C(glb.buffer, glb.byteOffset+offset, a.count*({SCALAR:1,VEC3:3,VEC4:4}[a.type]));
};
const p = doc.meshes[0].primitives[0], {POSITION,NORMAL,JOINTS_0,WEIGHTS_0} = p.attributes;
const pos=access(POSITION), norm=access(NORMAL), joints=access(JOINTS_0), weights=access(WEIGHTS_0), idx=access(p.indices);
const names=JSON.parse(readFileSync(base+'rig.json')).bones;
const count=pos.length/3, coat=Buffer.alloc(count*6);
const points=Array.from({length:count},(_,i)=>pos.subarray(3*i,3*i+3));
const normals=Array.from({length:count},(_,i)=>norm.subarray(3*i,3*i+3));
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const region = n => /tail/.test(n)?5:/^(thigh|shin|foot|H[LR])/.test(n)?4:/^(upper|forearm|palm|F[LR])/.test(n)?3:/^(neck|chest|scapula)/.test(n)?1:/^(jaw|head)/.test(n)?0:2;
const ranges=[[.0015,.0045],[.0055,.01],[.0045,.009],[.001,.0045],[.0015,.0065],[.0065,.012]];
// Protected material shells are derived from the same pinned asset, not names alone.
const gloss=doc.meshes[0].primitives.find(p=>doc.materials[p.material].name==='gloss');
const gp=access(gloss.attributes.POSITION), gj=access(gloss.attributes.JOINTS_0), gw=access(gloss.attributes.WEIGHTS_0);
const dominant=(i,j,w)=>names[j[i*4+[0,1,2,3].reduce((a,b)=>w[4*i+b]>w[4*i+a]?b:a,0)]];
const shells=new Map();
for(let i=0;i<gp.length/3;i++){
  const name=dominant(i,gj,gw), x=gp[i*3],y=gp[i*3+1],z=gp[i*3+2];
  const id=name==='head'?('eye'+(y>0?'R':'L')):name;
  const box=shells.get(id)??[[Infinity,Infinity,Infinity],[-Infinity,-Infinity,-Infinity]];
  [x,y,z].forEach((v,k)=>{box[0][k]=Math.min(v,box[0][k]);box[1][k]=Math.max(v,box[1][k]);});
  shells.set(id,box);
}
const protectedIds=new Uint8Array(count);
const protection=(i)=>{
  const [x,y,z]=points[i], name=dominant(i,joints,weights), n=normals[i];
  for(const [id,[lo,hi]] of shells){
    if(id.startsWith('eye')?name!=='head':name.slice(0,-1)!==id.slice(0,-1))continue;
    if(points[i].every((v,k)=>v>=lo[k]-.9&&v<=hi[k]+.9))return id.startsWith('eye')?1:2;
  }
  // Nose leather and lip interior, distinct from whiskered cheeks and furry chin.
  if(name==='head'&&x<41&&Math.abs(y)<15&&z>125)return 3;
  if((name==='jaw'||name==='head') && x<62 && Math.abs(y)<15 && z>=114 && z<=136 && (n[2]>.15||x<38))return 4;
  // Four anatomically bound sole surfaces; side and toes are not excluded by an
  // absolute low-Z cut alone. Keep the rounded outer edges for floor grooming.
  if(/^(palm|foot|[FH][LR]digit)/.test(name) && z<10 && n[2]<-.48)return 5;
  return 0;
};
const memberships=[];
for(let i=0;i<count;i++){
  const [x,y,z]=points[i], w=Array(6).fill(0);
  for(let k=0;k<4;k++) w[region(names[joints[i*4+k]]??'pelvis')]+=weights[i*4+k];
  const id=w.indexOf(Math.max(...w));
  memberships.push(id);
  const wave=(Math.sin(x*.093+y*.117+z*.056)+1)*.5;
  const length=w.reduce((acc,v,k)=>acc+v*(ranges[k][0]+(ranges[k][1]-ranges[k][0])*wave),0);
  const exposed=protectedIds[i]=protection(i);
  // Two signed components encode the flow's lateral and vertical deflections from rest +X.
  // Part the coat gradually over the body centreline. With sign(y), a rest
  // edge crossing the spine could flip the lateral direction by almost one
  // unit, independent of edge length. Blend the neighbouring bone regions too.
  const side=y/Math.sqrt(y*y+18*18);
  let lateral=side*w.reduce((sum,n,k)=>sum+n*[.14,.14,.48,.14,.14,0][k],0);
  let vertical=w.reduce((sum,n,k)=>sum+n*[-.12,-.9,-.52,-.65,-.75,-.16][k],0);
  if(id===0||id>=3){
    lateral=id===5?0:Math.sign(y)*.14;
    vertical=[-.12,-.9,-.52,-.65,-.75,-.16][id];
  }
  if(id===0){
    // Maintain shorter fur near lips; comb the cheek outward and down instead
    // of applying the same tangential vector across the whole head.
    const cheek=Math.max(0,1-Math.hypot((x-74)/49,(Math.abs(y)-36)/30,(z-120)/43));
    lateral+=Math.sign(y)*cheek*.26;
    vertical-=cheek*.48;
  }
  coat.set([id,exposed?0:Math.round(length/.012*255),[118,198,142,166,145,180][id],exposed?0:[120,215,172,108,125,208][id],Math.round(127.5+lateral*127.5),Math.round(127.5+vertical*127.5)],i*6);
}
const edges=Array.from({length:count},()=>new Set());
const connect=(a,b)=>{edges[a].add(b);edges[b].add(a);};
for(let i=0;i<idx.length;i+=3)for(let k=0;k<3;k++)connect(idx[i+k],idx[i+(k+1)%3]);
const welded=new Map();
for(let i=0;i<count;i++){
  const key=Array.from(points[i],v=>Math.round(v*10000)).join(':');
  const rest=welded.get(key)??[];
  for(const k of rest)if((memberships[k]===memberships[i]||[memberships[k],memberships[i]].every(n=>n<3))&&dot(normals[k],normals[i])>.72)connect(k,i);
  rest.push(i);welded.set(key,rest);
}
// Fade the coat across its actual connected boundary, including indexed
// seams, rather than either shaving whole triangles or letting a full-length
// strand sit right against the edge of a palm, nose, or eye.
const distanceToMask=new Float64Array(count).fill(Infinity);
let wavefront=[];
for(let i=0;i<count;i++)if(protectedIds[i]){
  distanceToMask[i]=0;
  wavefront.push(i);
}
for(let pass=0;pass<12 && wavefront.length;pass++){
  const edgeWave=new Set();
  for(const i of wavefront)for(const next of edges[i]){
    const d=distanceToMask[i]+distance(points[i],points[next]);
    if(d>=9 || d>=distanceToMask[next]-1e-8)continue;
    distanceToMask[next]=d;edgeWave.add(next);
  }
  wavefront=[...edgeWave];
}
const tapered=[];
for(let i=0;i<count;i++){
  if(protectedIds[i]||!Number.isFinite(distanceToMask[i]))continue;
  const t=distanceToMask[i]/9, ramp=t*t*(3-2*t);
  const k=i*6;
  coat[k+1]=Math.max(1,Math.round(coat[k+1]*(.30+.7*ramp)));
  coat[k+3]=Math.max(1,Math.round(coat[k+3]*(.45+.55*ramp)));
  tapered.push(i);
}
const contacts=[
  ['FL',5184,[7705,7701,7700],[.576112,.049520,.374367]],
  ['FR',1221,[1708,1712,1714],[.121328,.546344,.332328]],
].map(([name,face,vertices,bary])=>{
  if(vertices.some((v,k)=>idx[3*face+k]!==v))throw Error('Contact triangle ordering changed: '+name);
  const sum=bary.reduce((a,b)=>a+b,0);bary=bary.map(x=>x/sum);
  const center=[0,1,2].map(k=>vertices.reduce((a,v,i)=>a+points[v][k]*bary[i],0));
  const normal=[0,1,2].map(k=>vertices.reduce((a,v,i)=>a+normals[v][k]*bary[i],0));
  const accepted=new Set(name==='FL'?[3]:[0,1,2]);
  const to=new Map(), queue=[];
  vertices.forEach(i=>{const d=distance(points[i],center);to.set(i,d);queue.push([d,i]);});
  while(queue.length){
    queue.sort((a,b)=>b[0]-a[0]);const [d,i]=queue.pop();
    if(d!==to.get(i))continue;
    for(const k of edges[i]){
      const next=d+distance(points[i],points[k]);
      if(next>=8.01 || next>=(to.get(k)??Infinity) || !accepted.has(memberships[k]) || !coat[k*6+1] || dot(normal,normals[k])<.32)continue;
      to.set(k,next);queue.push([next,k]);
    }
  }
  const patch=[...to].filter(([i,d])=>d<8.01&&coat[6*i+1]).sort((a,b)=>a[0]-b[0]);
  return {name,face,vertices,bary,indices:patch.map(([i])=>i),weights:patch.map(([,d])=>+((1-(d/8.011)**2)**2).toFixed(6))};
});
const picked=Array.from({length:6},()=>[]);
for(let f=0;f<idx.length/3;f++){
  const vs=Array.from(idx.subarray(f*3,f*3+3));
  if(vs.some(v=>!coat[v*6+1]))continue;
  const [a,b,c]=vs.map(v=>points[v]), u=b.map((x,k)=>x-a[k]), v=c.map((x,k)=>x-a[k]);
  const area=Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]);
  if(area<.06)continue;
  const rand=((Math.imul(f+1,2654435761)>>>0)+1)/4294967297;
  picked[memberships[vs[0]]].push([f,Math.log(rand)/area]);
}
picked.forEach(list=>list.sort((a,b)=>b[1]-a[1]));
// The root triangles here are dry-mask eligible, but the complete posed
// strand strip crossed actual protected geometry in this pinned model.
// Preserve density and order by replacing them with a verified emitter
// from the same anatomical region, without changing the skin or rig.
const sweptProtectedFaces = new Map([
  [0, new Set([342,9403,9534,9547])], // inner mouth in head and jaw articulation
  [3, new Set([6047])],              // left front claw during a crossed regrip
]);
const alternates = picked.map((list, region) => list.slice(128)
  .map(([face])=>face).filter(face=>!sweptProtectedFaces.get(region)?.has(face)));
const used = picked.map(()=>0);
const armRegion = face => dominant(idx[face*3],joints,weights);
const taken = new Set();
const cards=[];
for(let row=0;row<128;row++)for(const [region,list] of picked.entries())if(list[row]){
  const face=list[row][0];
  if(sweptProtectedFaces.get(region)?.has(face)){
    const replacement=alternates[region].find(candidate=>!taken.has(candidate)&&
      (region!==3||armRegion(candidate)===armRegion(face)));
    if(replacement===undefined)throw Error('No alternate coat emitter in region '+region);
    taken.add(replacement);
    used[region]++;
    cards.push(replacement);
  }else cards.push(face);
}
for(const [region,excluded] of sweptProtectedFaces)
  if(used[region]!==excluded.size)throw Error('Pinned posed emitter set changed in region '+region);
writeFileSync(base+'coat-fields.bin',coat);
writeFileSync(base+'coat-layout.json',JSON.stringify({version:2,sha,count,contacts,cards,protected:Array.from(protectedIds.entries()).filter(([,kind])=>kind)}));
console.log({sha,count,tapered:tapered.length,cards:cards.length,contacts:contacts.map(c=>[c.name,c.indices.length])});
