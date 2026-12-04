import * as T from 'three';
import {CoatField, LENGTH} from './coat-field.js';
import {padWorld, pin} from './pose.js';

const MODEL='def350995c970fe596bd7bb1a4bfaf16ecfbb41e796e5a62be300c59e93a1a91';
const clamp=(n,lo=0,hi=1)=>Math.min(hi,Math.max(lo,n));
const V=()=>new T.Vector3();
export function contactPressure(match,role,k){
  const paw=match.paws[role][k], contact=role===0?k:1-k;
  const impact=match.events.findLast(e=>e.contact===contact && match.now-e.t<90 &&
    (e.type==='clash'||(e.actor===role&&['hit','counter'].includes(e.type))));
  if(impact)return 1;
  const age=Math.max(0,match.now-paw.since);
  if(paw.mode==='push')return .15+.70*clamp(age/500);
  if(paw.mode==='guard'||paw.mode==='return')return .35;
  return .15;
}
export function validCoat(layout,bytes,modelSha) {
  return layout?.version===1 && layout.sha===MODEL && modelSha===MODEL &&
    layout.count===16571 && bytes?.length===layout.count*6 &&
    layout.cards?.length===768 && layout.cards.every(f=>Number.isInteger(f)&&f>=0&&f<18278) &&
    layout.contacts?.length===2 && layout.contacts.every(c =>
      c.vertices?.length===3 && c.bary?.length===3 &&
      c.vertices.every(i=>Number.isInteger(i)&&i>=0&&i<layout.count) &&
      c.indices?.length===c.weights?.length && c.indices.every(i=>Number.isInteger(i)&&i>=0&&i<layout.count) &&
      c.weights.every(w=>Number.isFinite(w)&&w>=0&&w<=1) && c.bary.every(w=>Number.isFinite(w)&&w>=0&&w<=1));
}
export class CoatQuality {
  constructor() {this.level=768;this.reset();}
  reset(){this.start=null;this.last=null;this.samples=[];this.window=null;this.bad=0;}
  sample(t){
    if(this.start===null)this.start=t;
    const dt=this.last===null?0:t-this.last;this.last=t;
    if(dt<=0){this.samples=[];this.window=null;this.bad=0;return;}
    if(t-this.start<1000)return;
    if(this.window===null)this.window=t;
    this.samples.push(dt);
    if(t-this.window<2000)return;
    const s=this.samples.sort((a,b)=>a-b),p95=s[Math.ceil(.95*s.length)-1];
    this.bad=p95>33?this.bad+1:0;
    if(this.bad===2){this.level=this.level===768?256:0;this.bad=0;}
    this.samples=[];this.window=t;
  }
}
function coatMaterial(source) {
  const mat=source.clone();
  mat.onBeforeCompile=shader=>{
    shader.vertexShader=shader.vertexShader
      .replace('#include <common>','#include <common>\nattribute vec4 coatState; attribute vec3 coatGroom; varying vec4 vCoat; varying vec3 vGroom; varying vec3 vCoatPos;')
      .replace('#include <begin_vertex>','#include <begin_vertex>\ntransformed -= normal * coatState.x; vCoat = coatState; vGroom=coatGroom; vCoatPos=position;');
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <common>','#include <common>\nvarying vec4 vCoat; varying vec3 vGroom; varying vec3 vCoatPos;')
      .replace('#include <color_fragment>',`#include <color_fragment>
      vec2 f=vGroom.xy+vec2(vCoat.z,vCoat.w)*.48;
      float along=dot(vCoatPos, normalize(vec3(1.,f)));
      float lines=sin(vCoatPos.y*3.4+vCoatPos.z*2.9-along*1.1+sin(along*.61));
      float fibers=lines*(1.-smoothstep(.22,1.6,fwidth(along)));
      diffuseColor.rgb *= (1. + fibers*.105*vGroom.z) * (1.-.27*vCoat.y);
      `);
  };
  mat.customProgramCacheKey=()=> 'marmot-coat-v1';
  return mat;
}
function cardMaterial(map) {
  const m=new T.MeshStandardMaterial({map,roughness:.93,side:T.DoubleSide,alphaTest:.20});
  m.onBeforeCompile=s=>{
    s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nattribute vec2 strand; varying vec2 vStrand;').replace('#include <begin_vertex>','#include <begin_vertex>\nvStrand=strand;');
    s.fragmentShader=s.fragmentShader.replace('#include <common>','#include <common>\nvarying vec2 vStrand;').replace('#include <alphatest_fragment>',`
      float width = 1. - vStrand.y * .9;
      diffuseColor.a *= (1.-smoothstep(width*.62,width,abs(vStrand.x))) * (1.-smoothstep(.40,1.,vStrand.y));
      #include <alphatest_fragment>
    `);
  };
  m.customProgramCacheKey=()=> 'marmot-strand-v1';
  return m;
}
const a=V(), b=V(), c=V(), center=V(), edge=V(), n=V(), f=V(), tip=V(), x=V(), local=V(), q=new T.Quaternion();
export class ActorCoat {
  constructor(rig, data, scene) {
    this.rig=rig;this.data=data;
    rig.actor.traverse(o=>{if(o.isSkinnedMesh && o.material?.name==='coat')this.mesh=o;});
    const mesh=this.mesh;
    if(!mesh || mesh.geometry.attributes.position.count!==data.layout.count)throw Error('Unexpected coat geometry');
    mesh.geometry=mesh.geometry.clone();
    mesh.material=coatMaterial(mesh.material);
    const {count,cards}=data.layout;
    this.field=new CoatField(count);
    this.state=new T.BufferAttribute(new Float32Array(count*4),4).setUsage(T.DynamicDrawUsage);
    mesh.geometry.setAttribute('coatState',this.state);
    const groom=new Float32Array(count*3);
    this.floor=[];
    const p=mesh.geometry.attributes.position, normals=mesh.geometry.attributes.normal;
    for(let i=0;i<count;i++){
      const k=i*6,region=data.bytes[k];
      groom.set([(data.bytes[k+4]-127.5)/127.5,(data.bytes[k+5]-127.5)/127.5,data.bytes[k+3]/255],i*3);
      if (data.bytes[k+1] && (region>=4 || region===3) && (normals.getZ(i)<-.35) && (region===5 || p.getZ(i)<24))this.floor.push(i);
    }
    mesh.geometry.setAttribute('coatGroom',new T.BufferAttribute(groom,3));
    const g=new T.BufferGeometry();
    this.cardP=new T.BufferAttribute(new Float32Array(cards.length*12),3).setUsage(T.DynamicDrawUsage);
    g.setAttribute('position',this.cardP);
    this.cardN=new T.BufferAttribute(new Float32Array(cards.length*12),3).setUsage(T.DynamicDrawUsage);
    g.setAttribute('normal',this.cardN);
    const uv=[],strand=[],indices=[],sourceUV=mesh.geometry.attributes.uv;
    for(const [i,face] of cards.entries()){
      const ids=[0,1,2].map(k=>mesh.geometry.index.getX(face*3+k));
      const u=ids.reduce((s,v)=>s+sourceUV.getX(v)/3,0),v=ids.reduce((s,j)=>s+sourceUV.getY(j)/3,0);
      for(let k=0;k<4;k++)uv.push(u,v);
      strand.push(-1,0,1,0,-1,1,1,1);
      const o=i*4;indices.push(o,o+1,o+2,o+2,o+1,o+3);
    }
    g.setIndex(indices);g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.setAttribute('strand',new T.Float32BufferAttribute(strand,2));
    this.card=new T.Mesh(g,cardMaterial(mesh.material.map));
    this.card.frustumCulled=false;scene.add(this.card);
    this.previousPelvis=null;this.tail=[V(),V(),V()];
  }
  reset(){
    this.field.reset();this.state.array.fill(0);this.state.clearUpdateRanges();this.state.needsUpdate=true;
    this.previousPelvis=null;this.tail.forEach(v=>v.set(0,0,0));
  }
  length(i){return this.data.bytes[i*6+1]/255*.012*LENGTH;}
  syncSkin(){
    // CPU sampling must see the same joint world matrices and attached bind inverse
    // as the next GPU draw. updateWorldMatrix on the mesh alone does neither.
    this.rig.actor.parent?.updateWorldMatrix(true,false);
    this.rig.actor.updateMatrixWorld(true);
  }
  vertex(i,out,depth=0){
    const {mesh}=this;
    out.fromBufferAttribute(mesh.geometry.attributes.position,i);
    if(depth)out.addScaledVector(local.fromBufferAttribute(mesh.geometry.attributes.normal,i),-depth);
    mesh.applyBoneTransform(i,out);return out.applyMatrix4(mesh.matrixWorld);
  }
  surface(cn, deformed=false){
    const vs=cn.vertices;
    this.vertex(vs[0],a,deformed?this.state.getX(vs[0]):0);
    this.vertex(vs[1],b,deformed?this.state.getX(vs[1]):0);
    this.vertex(vs[2],c,deformed?this.state.getX(vs[2]):0);
    n.crossVectors(edge.subVectors(b,a),x.subVectors(c,a)).normalize();
    center.copy(a).multiplyScalar(cn.bary[0]).addScaledVector(b,cn.bary[1]).addScaledVector(c,cn.bary[2]);
    if(deformed)center.addScaledVector(n,vs.reduce((s,i,k)=>s+this.length(i)*(1-.6*this.state.getY(i))*cn.bary[k],0));
    return {p:center.clone(),normal:n.clone()};
  }
  slideFrame(cn){
    const [ia,ib,ic]=cn.vertices;
    // Map posed displacement into a frame with a defined direction in bind space.
    const p=this.mesh.geometry.attributes.position;
    const ra=V().fromBufferAttribute(p,ia),rb=V().fromBufferAttribute(p,ib),rc=V().fromBufferAttribute(p,ic);
    const pa=this.vertex(ia,V()),pb=this.vertex(ib,V()),pc=this.vertex(ic,V());
    const edges=[[rb.sub(ra),pb.sub(pa)],[rc.sub(ra),pc.sub(pa)]];
    const tangent=k=>{
      const dir=V();
      for(const [rest,posed] of edges)dir.addScaledVector(posed,rest.getComponent(k)/Math.max(rest.lengthSq(),1e-6));
      return dir.normalize();
    };
    return [tangent(1),tangent(2)];
  }
  update(t,paws){
    const field=this.field;
    const changed=field.step(t,paws);
    this.floorState ??= new Float32Array(this.floor.length);
    if(changed.length===0 && this.lastFloor===t)return;
    const dt=Math.max(0,t-(this.lastFloor??t-1000/120));
    this.lastFloor=t;
    this.floor.forEach((i,k)=>{
      const d=this.vertex(i,a).z;
      const p=clamp(1-Math.max(0,d)/Math.max(.02,this.length(i)));
      this.floorState[k]=p+(this.floorState[k]-p)*2**(-dt/(p>this.floorState[k]?35:110));
    });
    const set=(i,compression)=>{
      const depth=field.depth(i),y=field.slope[i*2],z=field.slope[i*2+1];
      if(Math.abs(this.state.getX(i)-depth)+Math.abs(this.state.getY(i)-compression)+Math.abs(this.state.getZ(i)-y)+Math.abs(this.state.getW(i)-z)<1e-6)return;
      this.state.setXYZW(i,depth,compression,y,z);this.state.addUpdateRange(i*4,4);
    };
    for(const i of changed)set(i,field.compression[i]);
    this.floor.forEach((i,k)=>set(i,Math.max(field.compression[i],this.floorState[k])));
    if(this.state.updateRanges.length)this.state.needsUpdate=true;
  }
  setTail(t,dt){
    const pelvis=this.rig.byName.pelvis, now=pelvis.getWorldPosition(V()), rotation=pelvis.getWorldQuaternion(new T.Quaternion());
    const vel=V(), turn=V();
    if(this.previousPelvis){
      vel.subVectors(now,this.previousPelvis.now).applyQuaternion(q.copy(rotation).invert());
      q.copy(this.previousPelvis.rotation).invert().multiply(rotation);
      if(q.w<0)q.set(-q.x,-q.y,-q.z,-q.w);
      turn.set(q.x,q.y,q.z);
    }
    for(const [j,angles] of this.tail.entries()){
      const bone=this.rig.byName['tail'+j],limit=[2,5,8][j]*Math.PI/180;
      if(dt>0){
        const goal=V().set(0,clamp(vel.x*.055/dt-20*turn.y/dt,-limit,limit),clamp(-vel.y*.055/dt-20*turn.z/dt,-limit,limit));
        angles.lerp(goal,1-2**(-dt/[25,55,85][j]));
      }
      // If a correction pushes the centerline down into the floor, retain the recorded pose.
      const base=bone.quaternion.clone(),before=bone.getWorldPosition(a).z;
      bone.rotateY(angles.y);bone.rotateZ(angles.z);
      const end=this.rig.byName['tail'+Math.min(2,j+1)];
      if(end.getWorldPosition(b).z<Math.min(0,before))bone.quaternion.copy(base);
    }
    if(dt>0 || !this.previousPelvis)this.previousPelvis={now,rotation};
  }
  drawCards(limit){
    this.card.visible=limit>0;
    this.card.geometry.setDrawRange(0,limit*6);
    if(!limit)return;
    const {mesh,data,state}=this, ids=mesh.geometry.index;
    this.syncSkin();
    const normalize=(i)=> (data.bytes[i]-127.5)/127.5;
    for(let i=0;i<limit;i++){
      const face=data.layout.cards[i], ia=ids.getX(face*3),ib=ids.getX(face*3+1),ic=ids.getX(face*3+2);
      this.vertex(ia,a,state.getX(ia));this.vertex(ib,b,state.getX(ib));this.vertex(ic,c,state.getX(ic));
      center.copy(a).add(b).add(c).multiplyScalar(1/3);
      n.crossVectors(edge.subVectors(b,a),x.subVectors(c,a)).normalize();
      f.set(1,normalize(ia*6+4)+state.getZ(ia),normalize(ia*6+5)+state.getW(ia));
      f.transformDirection(mesh.matrixWorld).addScaledVector(n,-f.dot(n));
      if(f.lengthSq()<.00001)f.copy(edge);
      f.normalize();
      const pressure=(state.getY(ia)+state.getY(ib)+state.getY(ic))/3;
      const len=(this.length(ia)+this.length(ib)+this.length(ic))/3*(1-.6*pressure);
      tip.copy(center).addScaledVector(n,len*(.73-.36*pressure)).addScaledVector(f,len*(.64+.34*pressure));
      edge.crossVectors(n,f).normalize().multiplyScalar(.18+len*.16);
      local.crossVectors(edge,x.subVectors(tip,center)).normalize();
      for(let k=0;k<4;k++){
        x.copy(k<2?center:tip).addScaledVector(edge,(k%2?1:-1)*(k<2?1:.19));
        this.cardP.setXYZ(i*4+k,x.x,x.y,x.z);
        this.cardN.setXYZ(i*4+k,local.x,local.y,local.z);
      }
    }
    for(const attr of [this.cardP,this.cardN]){
      attr.clearUpdateRanges();attr.addUpdateRange(0,limit*12);attr.needsUpdate=true;
    }
  }
}
export class DuelCoat {
  constructor(rigs,data,scene){this.actors=rigs.map(r=>new ActorCoat(r,data,scene));this.contacts=data.layout.contacts;this.quality=new CoatQuality();this.reset();}
  reset(){this.t=0;this.last=null;this.mode=null;this.before=null;this.prior=new Map();this.contacting=new Set();this.actors.forEach(a=>{a.reset();a.lastFloor=null;a.floorState?.fill(0);});this.quality.reset();}
  beforePin(){this.before=this.actors.map(a=>this.contacts.map(c=>padWorld(a.rig.limbs[c.name])));}
  apply(mode,elapsed,match){
    const keyed=mode==='battle'||mode==='paused';
    const time=keyed?match.now:elapsed;
    const family=keyed?'battle':mode==='result'?'finish':mode;
    const dt=this.mode===family && mode!=='paused' ? clamp(time-this.last,0,250):0;
    if(this.mode!==family)this.actors.forEach(a=>{a.previousPelvis=null;});
    this.mode=family;this.last=time;this.t+=dt;
    this.actors.forEach(a=>{a.setTail(this.t,dt);a.syncSkin();});
    const targets=[[],[]], links=[];
    if(keyed)for(const [role,a] of this.actors.entries()){
      const other=this.actors[1-role];
      for(const [k,cn] of this.contacts.entries()){
        const paw=match.paws[role][k], limb=a.rig.limbs[cn.name], key=role*2+k;
        const surface=other.surface(cn), pad=padWorld(limb), gap=pad.distanceTo(surface.p);
        const isHeld=this.contacting.has(key);
        const threshold=LENGTH*(isHeld?.006:.003);
        if(paw.mode==='regrip'||gap>threshold){if(mode!=='paused'){this.prior.delete(key);this.contacting.delete(key);}continue;}
        if(mode!=='paused')this.contacting.add(key);
        const raw=this.before?.[role]?.[k]??pad;
        // Measure tangential relative motion before aligning the two paws to the surface.
        const relative=raw.clone().sub(surface.p), prior=this.prior.get(key);
        const slide=prior?relative.clone().sub(prior):V();
        slide.addScaledVector(surface.normal,-slide.dot(surface.normal));
        const torque=slide.length()>LENGTH*.04?V():slide.multiplyScalar(.75);
        if(dt>0||!prior)this.prior.set(key,relative);
        const axes=other.slideFrame(cn);
        const pressure=contactPressure(match,role,k);
        targets[1-role].push({...cn,pressure,slide:axes.map(axis=>clamp(torque.dot(axis),-1,1))});
        links.push({role,cn,limb});
      }
    }
    if(mode!=='paused')this.actors.forEach((a,i)=>a.update(this.t,targets[i]));
    for(let i=0;i<2;i++)for(const name of ['FR','FL'])for(const {role,cn,limb} of links){
      if(cn.name!==name)continue;
      const other=this.actors[1-role];
      const target=other.surface(cn,true).p;
      // Refuse a large visual correction if the old pose is already outside the validated range.
      const base=padWorld(limb);
      if(base.distanceTo(target)<LENGTH*.016){
        pin(limb,target);
        this.actors[role].syncSkin();
      }
    }
    if(mode==='battle')this.quality.sample(performance.now());
    else this.quality.reset();
    this.actors.forEach(a=>a.drawCards(this.quality.level));
  }
}
