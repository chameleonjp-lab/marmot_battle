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
  const walls=new Map(), key=i=>rest[i].toArray().map(x=>Math.round(x*10000)).join(':');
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
  return {corridor,rest,normals,origin,seed,neighbors,incident,key,faces};
}

export function projectContact(graph, posed, target, previousFace=graph.seed.face, anchor=null) {
  let score=Infinity, result=null;
  const candidates=[previousFace,...(graph.neighbors.get(previousFace)??[])];
  for(const face of candidates){
    const vertices=graph.faces.get(face);
    if(!vertices)continue;
    triangle.set(...vertices.map(posed));
    triangle.closestPointToPoint(target,point);
    if(anchor&&point.distanceToSquared(anchor)>(.027*LENGTH)**2)continue;
    const d=point.distanceToSquared(target)+(face===previousFace?0:1e-6);
    if(d>=score || !triangle.getBarycoord(point,bary))continue;
    score=d;
    result={name:graph.seed.name,face,vertices,bary:bary.toArray()};
  }
  return result??graph.seed;
}

// Spread pressure over surface edges; do not use Euclidean distance to jump across folds.
// The vertex distance from the moving barycentric origin is continuous at welded edges.
export function contactPatch(graph, contact) {
  const {rest,normals,key,incident,faces}=graph;
  const center=V(), queue=[], best=new Map(), visited=new Set();
  contact.vertices.forEach((i,j)=>center.addScaledVector(rest[i],contact.bary[j]));
  normal.set(0,0,0);contact.vertices.forEach((i,j)=>normal.addScaledVector(normals[i],contact.bary[j]));
  normal.normalize();
  tangent.set(1,0,0).addScaledVector(normal,-normal.x);
  if(tangent.lengthSq()<1e-4)tangent.set(0,1,0).addScaledVector(normal,-normal.y);
  tangent.normalize();across.crossVectors(normal,tangent);
  const metric=(a,b)=>{
    delta.subVectors(a,b);
    return Math.hypot(delta.dot(tangent)/ALONG,delta.dot(across)/ACROSS,delta.dot(normal)/ACROSS);
  };
  const offer=(i,d)=>{if(d<1 && d<(best.get(i)??Infinity)){best.set(i,d);queue.push([i,d]);}};
  for(const i of contact.vertices)offer(i,metric(rest[i],center));
  while(queue.length){
    queue.sort((a,b)=>b[1]-a[1]);const [i,d]=queue.pop();
    if(visited.has(i))continue;
    visited.add(i);
    for(const f of incident.get(key(i))??[])for(const j of faces.get(f))
      if(normals[i].dot(normals[j])>.72)offer(j,d+metric(rest[i],rest[j]));
  }
  return {indices:[...visited],weights:[...visited].map(i=>(1-best.get(i)**2)**2)};
}
