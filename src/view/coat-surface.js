import {Triangle,Vector3} from 'three';
import {LENGTH} from './coat-field.js';
const V=()=>new Vector3();
const triangle=new Triangle(), point=V(), bary=V(), normal=V(), tangent=V(), across=V(), delta=V();
const ALONG=.025*LENGTH, ACROSS=.016*LENGTH, EXTENT=.10*LENGTH;

// A connected corridor on the original surface. Weld matching seam vertices only when their
// normals and anatomical side permit it. A nearby but disconnected limb is never eligible.
export function makeCorridor(mesh, bytes, seed) {
  const {index,attributes:{position,normal}}=mesh.geometry;
  const rest=Array.from({length:position.count},(_,i)=>V().fromBufferAttribute(position,i));
  const normals=rest.map((_,i)=>V().fromBufferAttribute(normal,i));
  const origin=V();
  seed.vertices.forEach((i,k)=>origin.addScaledVector(rest[i],seed.bary[k]));
  const side=Math.sign(origin.y), seedNormal=V();
  seed.vertices.forEach((i,k)=>seedNormal.addScaledVector(normals[i],seed.bary[k]));
  // Lower corridor follows one forearm; upper corridor follows head/neck/chest.
  const allowed=i=>bytes[i*6+1] && rest[i].distanceToSquared(origin)<EXTENT**2 &&
    (seed.name==='FL'?bytes[i*6]===3&&rest[i].y*side>0:bytes[i*6]<3) &&
    seedNormal.dot(normals[i])>.2;
  const walls=new Map(), vertexKeys=[];
  const key=i=>vertexKeys[i]??=(rest[i].toArray().map(x=>Math.round(x*10000)).join(':'));
  const faces=new Map(), neighbors=new Map();
  for(let f=0;f<index.count/3;f++){
    const ids=[index.getX(f*3),index.getX(f*3+1),index.getX(f*3+2)];
    if(f!==seed.face&&!ids.every(allowed))continue;
    faces.set(f,ids);
    for(let k=0;k<3;k++){
      const ij=[ids[k],ids[(k+1)%3]].sort((a,b)=>key(a).localeCompare(key(b)));
      const e=ij.map(key).join('~');
      const prior=walls.get(e)??[];
      for(const [other,oi] of prior){
        if(!oi.every((o,j)=>normals[o].dot(normals[ij[j]])>.72))continue;
        (neighbors.get(other)??neighbors.set(other,[]).get(other)).push(f);
        (neighbors.get(f)??neighbors.set(f,[]).get(f)).push(other);
      }
      prior.push([f,ij]);walls.set(e,prior);
    }
  }
  const reached=new Set([seed.face]), queue=[seed.face];
  for(const f of queue)for(const i of neighbors.get(f)??[])if(!reached.has(i)){reached.add(i);queue.push(i);}
  const corridor=queue.map(face=>({face,vertices:faces.get(face)}));
  const incident=new Map();
  for(const {face,vertices} of corridor)for(const i of vertices){
    const id=key(i);(incident.get(id)??incident.set(id,new Set()).get(id)).add(face);
  }
  const weldNormals=new Map();
  for(const {vertices} of corridor)for(const i of vertices){
    if(weldNormals.has(i))continue;
    const k=key(i), shared=new Set();
    for(const f of incident.get(k)??[])for(const j of faces.get(f))if(key(j)===k)shared.add(j);
    weldNormals.set(i,[...shared].reduce((n,j)=>n.add(normals[j]),V()).normalize());
  }
  // Topology and authored normals do not vary with poses. Keep first-visit
  // order so equal-cost paths expand exactly as with the original face fans.
  const patchTopology=new Map();
  for(const i of weldNormals.keys()){
    const faceIds=incident.get(key(i));
    const edges=new Set();
    for(const face of faceIds)for(const j of faces.get(face)){
      if(j!==i&&normals[i].dot(normals[j])>.72)edges.add(j);
    }
    patchTopology.set(i,{faceIds,edges:[...edges]});
  }
  return {corridor,rest,normals,weldNormals,origin,seed,neighbors,incident,key,faces,patchTopology};
}

const reach=(.027*LENGTH)**2;
const reachNormal=V(), diskCenter=V(), radial=V(), segment=V(), fromCenter=V(), candidate=V();
// Find the nearest point in the intersection of the triangle and the allowed
// sphere. Rejecting the unrestricted closest point loses the part of a face
// still inside reach and can snap a held paw backwards at the reach limit.
function clipToReach(tri, target, anchor, out) {
  tri.getNormal(reachNormal);
  if(!reachNormal.lengthSq())return false;
  const height=diskCenter.subVectors(anchor,tri.a).dot(reachNormal);
  const diskSq=reach-height*height;
  if(diskSq<0)return false;
  diskCenter.copy(anchor).addScaledVector(reachNormal,-height);
  radial.subVectors(target,diskCenter);
  radial.addScaledVector(reachNormal,-radial.dot(reachNormal));
  let best=Infinity;
  const consider=p=>{
    const d=p.distanceToSquared(target);
    if(d<best){best=d;out.copy(p);}
  };
  if(radial.lengthSq()>0||diskSq===0){
    candidate.copy(diskCenter).add(radial.setLength(Math.sqrt(diskSq)));
    if(tri.containsPoint(candidate))consider(candidate);
  }
  for(const [a,b] of [[tri.a,tri.b],[tri.b,tri.c],[tri.c,tri.a]]){
    segment.subVectors(b,a);
    const lengthSq=segment.lengthSq();
    if(!lengthSq)continue;
    fromCenter.subVectors(a,anchor);
    const mid=-fromCenter.dot(segment)/lengthSq;
    const remaining=reach-fromCenter.addScaledVector(segment,mid).lengthSq();
    if(remaining<0)continue;
    const r=Math.sqrt(remaining/lengthSq),lo=Math.max(0,mid-r),hi=Math.min(1,mid+r);
    if(lo>hi)continue;
    const f=candidate.subVectors(target,a).dot(segment)/lengthSq;
    consider(candidate.copy(a).addScaledVector(segment,Math.max(lo,Math.min(hi,f))));
  }
  return Number.isFinite(best);
}

export function projectContact(graph, posed, target, previousFace=graph.seed.face, anchor=null) {
  // Follow the connected strip across several triangles when one slow frame
  // spans more than a single edge. Never choose a geometrically close face
  // merely because it is near the goal: only permit an adjacency path.
  let face=graph.faces.has(previousFace)?previousFace:graph.seed.face;
  const cache=new Map();
  const evaluate=id=>{
    if(cache.has(id))return cache.get(id);
    const vertices=graph.faces.get(id);
    if(!vertices)return null;
    triangle.set(...vertices.map(posed));
    triangle.closestPointToPoint(target,point);
    const dist=point.distanceToSquared(target);
    const allowed=!anchor||point.distanceToSquared(anchor)<=reach||clipToReach(triangle,target,anchor,point);
    const snapped=allowed&&triangle.getBarycoord(point,bary)?{
      name:graph.seed.name,face:id,vertices,bary:bary.toArray(),boundedDist:point.distanceToSquared(target),
    }:null;
    const evaluated={face:id,dist,snapped};
    cache.set(id,evaluated);
    return evaluated;
  };
  let result=evaluate(face);
  let best=result?.snapped;
  const visited=new Set([face]);
  for(let hops=0;hops<6;hops++){
    // A two-edge lookahead crosses a tie at a shared corner without hopping
    // to a disconnected crease. Keep the path stable if the goal did not move.
    const neighbors=graph.neighbors.get(face)??[];
    let next=null;
    for(const id of neighbors){
      if(visited.has(id))continue;
      const q=evaluate(id);
      if(!q)continue;
      if(q.snapped&&(!best||q.snapped.boundedDist+1e-6<best.boundedDist))best=q.snapped;
      if(result&&q.dist+1e-6>=result.dist){
        if(q.dist>result.dist+1e-6)continue;
        for(const vertexNeighbor of graph.neighbors.get(id)??[]){
          if(visited.has(vertexNeighbor))continue;
          const beyond=evaluate(vertexNeighbor);
          if(beyond?.snapped&&(!best||beyond.snapped.boundedDist+1e-6<best.boundedDist))best=beyond.snapped;
          if(!beyond||beyond.dist+1e-6>=result.dist)continue;
          if(!next||beyond.dist<next.score)next={q,score:beyond.dist};
        }
      }else if(!next||q.dist<next.score)next={q,score:q.dist};
    }
    if(!next)break;
    result=next.q;face=result.face;visited.add(face);
    // The closest point is interior, so no shared edge still needs walking.
    if(result.snapped?.boundedDist<=1e-9)break;
  }
  if(!best)return graph.seed;
  const {boundedDist,...contact}=best;
  return contact;
}

// Small connected searches reuse the authored ordering at ties. The old
// stable descending sort, then pop, always visited the newer equal-cost
// entry first. Do not change that order at welded faces.
class SurfaceQueue {
  constructor(){
    this.ids=new Uint32Array(64);this.costs=new Float64Array(64);this.order=new Uint32Array(64);
    this.clear();
  }
  clear(){this.length=0;this.sequence=0;}
  grow(){
    const n=this.ids.length*2;
    for(const key of ['ids','costs','order']){
      const old=this[key];const grown=new old.constructor(n);
      grown.set(old);this[key]=grown;
    }
  }
  before(d,order,k){
    return d<this.costs[k]||(d===this.costs[k]&&order>this.order[k]);
  }
  copy(to,from){
    this.ids[to]=this.ids[from];this.costs[to]=this.costs[from];this.order[to]=this.order[from];
  }
  set(k,id,d,order){this.ids[k]=id;this.costs[k]=d;this.order[k]=order;}
  push(id,d){
    if(this.length===this.ids.length)this.grow();
    const order=this.sequence++;
    let k=this.length++;
    while(k>0){
      const parent=(k-1)>>1;
      if(!this.before(d,order,parent))break;
      this.copy(k,parent);k=parent;
    }
    this.set(k,id,d,order);
  }
  pop(){
    const first=this.ids[0];
    this.distance=this.costs[0];
    const last=--this.length;
    if(!last)return first;
    const id=this.ids[last], d=this.costs[last], order=this.order[last];
    let k=0;
    while(k*2+1<last){
      let child=k*2+1;
      const right=child+1;
      if(right<last&&this.before(this.costs[right],this.order[right],child))child=right;
      if(!this.before(this.costs[child],this.order[child],last))break;
      this.copy(k,child);k=child;
    }
    this.set(k,id,d,order);
    return first;
  }
}
// contactPatch is synchronous and already shares scratch vector storage.
const patchQueue=new SurfaceQueue();
const patchCenter=V(), patchFaces=new Map();
let patchCosts=new Float64Array(0), patchVisit=new Uint32Array(0), patchStamp=0;
function nextPatchStamp(size) {
  if(patchVisit.length<size){
    patchCosts=new Float64Array(size);
    patchVisit=new Uint32Array(size);
    patchStamp=0;
  }
  if(patchStamp>=0xfffffff9){patchVisit.fill(0);patchStamp=0;}
  return patchStamp+=2;
}
// Spread pressure over surface edges; do not use Euclidean distance to jump across folds.
// The vertex distance from the moving barycentric origin is continuous at welded edges.
export function contactPatch(graph, contact) {
  const {rest,normals,weldNormals,key,incident,faces,patchTopology}=graph;
  const center=patchCenter.set(0,0,0), queue=patchQueue, visited=[];
  const open=nextPatchStamp(rest.length), closed=open+1;
  // Reset logically rather than clearing 16,571 positions for each paw.
  // Read a reused cost only if the current search wrote its generation.
  const best=patchCosts, stamp=patchVisit;
  queue.clear();
  contact.vertices.forEach((i,j)=>center.addScaledVector(rest[i],contact.bary[j]));
  normal.set(0,0,0);contact.vertices.forEach((i,j)=>normal.addScaledVector(weldNormals?.get(i)??normals[i],contact.bary[j]));
  normal.normalize();
  tangent.set(1,0,0).addScaledVector(normal,-normal.x);
  if(tangent.lengthSq()<1e-4)tangent.set(0,1,0).addScaledVector(normal,-normal.y);
  tangent.normalize();across.crossVectors(normal,tangent);
  const metric=(a,b)=>{
    delta.subVectors(a,b);
    return Math.hypot(delta.dot(tangent)/ALONG,delta.dot(across)/ACROSS,delta.dot(normal)/ACROSS);
  };
  const offer=(i,d)=>{if(d<1 && (stamp[i]<open||d<best[i])){if(stamp[i]<open)stamp[i]=open;best[i]=d;queue.push(i,d);}};
  // Seed a local face fan using its shared barycentric support. Across an
  // edge the opposite corner's weight tends to zero: both faces then seed
  // the same nearby vertices with the same costs. Merely changing the face
  // number must not create or erase pressure. Searching then stays on the
  // original connected corridor so points across a fold cannot jump in.
  const localFaces=patchFaces;localFaces.clear();
  for(const [k,i] of contact.vertices.entries()){
    const w=contact.bary[k];
    if(w<=0)continue;
    for(const f of patchTopology?.get(i)?.faceIds??incident.get(key(i))??[])localFaces.set(f,(localFaces.get(f)??0)+w);
  }
  for(const [f,support] of localFaces)for(const i of faces.get(f)){
    if(normal.dot(weldNormals?.get(i)??normals[i])>.72)offer(i,metric(rest[i],center)+(1-support));
  }
  while(queue.length){
    const i=queue.pop(),d=queue.distance;
    if(stamp[i]===closed)continue;
    stamp[i]=closed;visited.push(i);
    const edges=patchTopology?.get(i)?.edges;
    if(edges)for(const j of edges)offer(j,d+metric(rest[i],rest[j]));
    else for(const f of incident.get(key(i))??[])for(const j of faces.get(f))
      if(normals[i].dot(normals[j])>.72)offer(j,d+metric(rest[i],rest[j]));
  }
  return {indices:visited,weights:visited.map(i=>(1-best[i]**2)**2)};
}

// Transport a posed tangent displacement into the original surface. Invert
// the triangle's full metric; treating skew edges as independent projections
// makes the same movement change direction at the diagonal of a flat patch.
export function bindSlide(rest, posed, worldStep) {
  const u=posed[1].clone().sub(posed[0]), v=posed[2].clone().sub(posed[0]);
  const uu=u.lengthSq(),uv=u.dot(v),vv=v.lengthSq(),det=uu*vv-uv*uv;
  if(det<=1e-10*Math.max(1,uu*vv))return [0,0];
  const du=worldStep.dot(u),dv=worldStep.dot(v);
  const a=(du*vv-dv*uv)/det,b=(dv*uu-du*uv)/det;
  return [a*(rest[1].y-rest[0].y)+b*(rest[2].y-rest[0].y),
          a*(rest[1].z-rest[0].z)+b*(rest[2].z-rest[0].z)];
}


// Resolve slide in the followed face, not in the neutral seed's plane.
// Removing a component along the seed normal first would introduce false
// shear for a paw approaching a differently oriented, adjacent triangle.
export function trackedSlide(rest, posed, localTravel, receiverMatrix, dt) {
  const worldTravel=localTravel.clone().transformDirection(receiverMatrix)
    .multiplyScalar(localTravel.length()*Math.min(3,16/Math.max(1,dt)));
  return bindSlide(rest,posed,worldTravel);
}
