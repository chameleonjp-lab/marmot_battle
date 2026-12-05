import * as T from 'three';
import {CoatSkin} from './coat-skin.js';
import {CoatField, LENGTH} from './coat-field.js';
import {makeCorridor,projectContact,contactPatch,trackedSlide} from './coat-surface.js';
import {padWorld, pin} from './pose.js';

const MODEL='def350995c970fe596bd7bb1a4bfaf16ecfbb41e796e5a62be300c59e93a1a91';
const clamp=(n,lo=0,hi=1)=>Math.min(hi,Math.max(lo,n));
const V=()=>new T.Vector3();
const compressedFurLength=(length,compression)=>length*(1-.6*compression);
const furNormalThickness=(length,compression)=>length*(.73-.36*compression);
// Roll a grounded tip along the floor without shortening the strand or
// moving its skin attachment. The tapered corners must clear the plane too.
export function layFloorTip(tip, root, strandEdge, groomDirection){
  if(root.z<0)return false;
  const minTipZ=.19*Math.abs(strandEdge.z);
  if(tip.z>=minTipZ)return false;
  const dx=tip.x-root.x,dy=tip.y-root.y,dz=tip.z-root.z;
  const reach=Math.hypot(dx,dy),raised=minTipZ-root.z;
  const planar=Math.sqrt(Math.max(0,reach*reach+dz*dz-raised*raised));
  if(reach>1e-6){
    tip.x=root.x+dx*planar/reach;tip.y=root.y+dy*planar/reach;
  }else{
    const h=Math.hypot(groomDirection.x,groomDirection.y);
    tip.x=root.x+(h>1e-6?groomDirection.x/h:1)*planar;
    tip.y=root.y+(h>1e-6?groomDirection.y/h:0)*planar;
  }
  tip.z=minTipZ;
  return true;
}

// Coalesce small clean gaps to trade at most 64 extra bytes per gap
// for one fewer WebGL bufferSubData call. The CPU array is authoritative.
const COAT_UPLOAD_GAP=16;
function compactCoatRanges(ranges){
  if(ranges.length<2)return;
  ranges.sort((a,b)=>a.start-b.start);
  let last=0;
  for(let i=1;i<ranges.length;i++){
    const current=ranges[last], next=ranges[i];
    const end=current.start+current.count;
    if(next.start<=end+COAT_UPLOAD_GAP)
      current.count=Math.max(end,next.start+next.count)-current.start;
    else ranges[++last]=next;
  }
  ranges.length=last+1;
}

// Visual-only groom response. It must settle promptly when a different
// forepaw takes the load; the receiving skin and physical coat decay stay intact.
export function visualPawLoad(old,goal,dt){
  if(dt<=0)return old;
  const next=goal+(old-goal)*2**(-dt/(goal>old?52:36));
  return next<.005?0:next;
}

export function contactPressure(match,role,k){
  const paw=match.paws[role][k], contact=role===0?k:1-k;
  // Match.emit appends at the current, monotonically advancing match time;
  // overtime clears the history. An old event cannot add impact pressure.
  for(let i=match.events.length-1;i>=0;i--){
    const e=match.events[i];
    if(match.now-e.t>=90)break;
    if(e.contact===contact&&(e.type==='clash'||(e.actor===role&&(e.type==='hit'||e.type==='counter'))))return 1;
  }
  const age=Math.max(0,match.now-paw.since);
  if(paw.mode==='push')return .15+.70*clamp(age/500);
  if(paw.mode==='guard'||paw.mode==='return')return .35;
  // A free or recovering palm may still be within reach and keep its
  // surface anchor. That is not load; stop feeding the release decay.
  return paw.mode==='caught'?.15:0;
}
export function validCoat(layout,bytes,modelSha) {
  return layout?.version===2 && layout.sha===MODEL && modelSha===MODEL &&
    layout.count===16571 && bytes?.length===layout.count*6 &&
    layout.cards?.length===768 && layout.cards.every(f=>Number.isInteger(f)&&f>=0&&f<18278) &&
    Array.isArray(layout.protected) && layout.protected.every(([i,k])=>Number.isInteger(i)&&i>=0&&i<layout.count&&k>=1&&k<=5&&bytes[i*6+1]===0&&bytes[i*6+3]===0) &&
    layout.contacts?.length===2 && layout.contacts.every(c =>
      c.vertices?.length===3 && c.bary?.length===3 &&
      c.vertices.every(i=>Number.isInteger(i)&&i>=0&&i<layout.count) &&
      c.indices?.length===c.weights?.length && c.indices.every(i=>Number.isInteger(i)&&i>=0&&i<layout.count) &&
      c.weights.every(w=>Number.isFinite(w)&&w>=0&&w<=1) && c.bary.every(w=>Number.isFinite(w)&&w>=0&&w<=1));
}
const QUALITY_TRANSITION_MS=240;
export class CoatQuality {
  constructor() {this.level=768;this.fade=null;this.reset();}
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
    if(this.bad===2){
      const from=this.level;
      this.level=from===768?256:0;
      if(from!==this.level)this.fade={from,target:this.level,age:0};
      this.bad=0;
    }
    this.samples=[];this.window=t;
  }
  // Cards are interleaved by anatomical region. Retire one band at a
  // time instead of dropping a whole visible layer during the press.
  // It is draw-only: never changes contact, game time or the undercoat.
  drawBudget(dt){
    const fade=this.fade;
    if(!fade||fade.target!==this.level){this.fade=null;return this.level;}
    fade.age=Math.min(QUALITY_TRANSITION_MS,fade.age+Math.max(0,dt));
    if(fade.age===QUALITY_TRANSITION_MS){this.fade=null;return this.level;}
    const removed=Math.floor((fade.from-fade.target)*fade.age/QUALITY_TRANSITION_MS/6)*6;
    return fade.from-removed;
  }
}
function coatMaterial(source, load) {
  const mat=source.clone();
  mat.onBeforeCompile=shader=>{
    shader.uniforms.pawLoad=load;
    shader.vertexShader=shader.vertexShader
      .replace('#include <common>','#include <common>\nattribute vec4 coatState; attribute vec3 coatGroom; attribute vec2 coatArm; varying vec2 vCoatArm; varying vec4 vCoat; varying vec3 vGroom; varying vec3 vCoatPos;')
      .replace('#include <begin_vertex>','#include <begin_vertex>\ntransformed -= normal * coatState.x; vCoat = coatState; vGroom=coatGroom; vCoatPos=position; vCoatArm=coatArm;');
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <common>','#include <common>\nuniform vec2 pawLoad; varying vec2 vCoatArm; varying vec4 vCoat; varying vec3 vGroom; varying vec3 vCoatPos;')
      .replace('#include <color_fragment>',`#include <color_fragment>
      vec2 f=vGroom.xy+vec2(vCoat.z,vCoat.w)*.48;
      float along=dot(vCoatPos, normalize(vec3(1.,f)));
      float lines=sin(vCoatPos.y*3.4+vCoatPos.z*2.9-along*1.1+sin(along*.61));
      float fibers=lines*(1.-smoothstep(.22,1.6,fwidth(along)));
      // An authorable short, dense undercoat stays visible without strand cards.
      // Change directional texture and reflectance where hairs are actually bent,
      // not the entire actor whenever a control is held.
      float laid = smoothstep(.02,.8,vCoat.y);
      // The loaded paw's arm coat catches light along the existing gesture,
      // including when the opposite torso occludes the actual contact patch.
      // This is a groom-only response, not pressure or an x-ray.
      float strain=clamp(dot(vCoatArm,pawLoad),0.,1.);
      float comb=cos(along*.98+sin(vCoatPos.z*.19)*.5)*(1.-smoothstep(.35,1.75,fwidth(along)));
      diffuseColor.rgb *= (1. + fibers*(.105+.20*laid)*vGroom.z) * (1.-.48*laid);
      diffuseColor.rgb *= 1.+strain*(.24 + .18*comb)*smoothstep(0.,.24,vGroom.z);
      `)
      .replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
      roughnessFactor=clamp(roughnessFactor+.06*vGroom.z-.16*smoothstep(.03,.8,vCoat.y),.55,1.);
      `);
  };
  mat.customProgramCacheKey=()=> 'marmot-coat-v2';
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
    this.skinStamp=0;this.skinSamplers=new Map();
    rig.actor.traverse(o=>{if(o.isSkinnedMesh && o.material?.name==='coat')this.mesh=o;});
    const mesh=this.mesh;
    if(!mesh || mesh.geometry.attributes.position.count!==data.layout.count)throw Error('Unexpected coat geometry');
    mesh.geometry=mesh.geometry.clone();
    this.load={value:new T.Vector2()};
    mesh.material=coatMaterial(mesh.material,this.load);
    const {count,cards}=data.layout;
    this.field=new CoatField(count);
    this.state=new T.BufferAttribute(new Float32Array(count*4),4).setUsage(T.DynamicDrawUsage);
    mesh.geometry.setAttribute('coatState',this.state);
    const groom=new Float32Array(count*3), arms=new Float32Array(count*2);
    const sleeve=mesh.skeleton.bones.map(b=>/^(?:A_)?(scapula|upper|forearm|palm)([LR])$/.exec(b.name));
    this.floor=[];this.tailSurface=new Map();this.forearmSurface=new Map([['FL',new Map()],['FR',new Map()]]);this.soles=new Map(['FL','FR','HL','HR'].map(n=>[n,new Map()]));
    rig.actor.traverse(o=>{
      if(!o.isSkinnedMesh)return;
      const {position,normal,skinIndex,skinWeight}=o.geometry.attributes;
      if(!skinIndex||!skinWeight)return;
      for(let i=0;i<position.count;i++){
        let j=0;for(let k=1;k<4;k++)if(skinWeight.getComponent(i,k)>skinWeight.getComponent(i,j))j=k;
        const name=(o.skeleton.bones[skinIndex.getComponent(i,j)]?.name??'').replace(/^A_/, '');
        // The posed lowest tail vertex can be on a side face, even if
        // its rest normal does not point down. Keep the whole tail skin.
        if(/^tail[0-2]$/.test(name)){
          if(!this.tailSurface.has(o))this.tailSurface.set(o,[]);
          this.tailSurface.get(o).push(i);
        }
        const arm=/^(?:upper|forearm|palm)([LR])$|^(F[LR])digit/.exec(name);
        if(arm){
          const parts=this.forearmSurface.get(arm[2]??'F'+arm[1]);
          if(!parts.has(o))parts.set(o,[]);
          parts.get(o).push(i);
        }
        if(position.getZ(i)>22||normal.getZ(i)>-.25)continue;
        const match=/^(palm|foot)([LR])$|^([FH][LR])digit/.exec(name);
        if(!match)continue;
        const side=match[3]??((match[1]==='palm'?'F':'H')+match[2]);
        // Dense plantar samples and the lowest original rim matter more than
        // the single theoretical pad point; an exposed claw is never groomed.
        if(i%3===0||position.getZ(i)<3){
          const set=this.soles.get(side);
          if(!set.has(o))set.set(o,[]);
          set.get(o).push(i);
        }
      }
    });
    const p=mesh.geometry.attributes.position, normals=mesh.geometry.attributes.normal;
    for(let i=0;i<count;i++){
      const k=i*6,region=data.bytes[k];
      if(data.bytes[k+3]){
        const si=mesh.geometry.attributes.skinIndex,sw=mesh.geometry.attributes.skinWeight;
        for(let j=0;j<4;j++){
          const hit=sleeve[si.getComponent(i,j)];
          if(hit)arms[2*i+(hit[2]==='L'?0:1)]+=sw.getComponent(i,j)*({scapula:.8,upper:1,forearm:1,palm:.45})[hit[1]];
        }
      }
      groom.set([(data.bytes[k+4]-127.5)/127.5,(data.bytes[k+5]-127.5)/127.5,data.bytes[k+3]/255],i*3);
      if (data.bytes[k+1] && (region>=4 || region===3) && (normals.getZ(i)<-.35) && (region===5 || p.getZ(i)<24))this.floor.push(i);
    }
    mesh.geometry.setAttribute('coatGroom',new T.BufferAttribute(groom,3));
    mesh.geometry.setAttribute('coatArm',new T.BufferAttribute(arms,2));
    this.cardVertices=[];
    this.rootCache=Array.from({length:count},()=>null);
    this.rootStamps=new Uint32Array(count);this.cardStamp=0;
    const g=new T.BufferGeometry();
    this.cardP=new T.BufferAttribute(new Float32Array(cards.length*12),3).setUsage(T.DynamicDrawUsage);
    g.setAttribute('position',this.cardP);
    this.cardN=new T.BufferAttribute(new Float32Array(cards.length*12),3).setUsage(T.DynamicDrawUsage);
    g.setAttribute('normal',this.cardN);
    const uv=[],strand=[],indices=[],sourceUV=mesh.geometry.attributes.uv;
    for(const [i,face] of cards.entries()){
      const ids=[0,1,2].map(k=>mesh.geometry.index.getX(face*3+k));
      const [r0,r1,r2]=ids.map(i=>V().fromBufferAttribute(p,i));
      const u0=r1.sub(r0),v0=r2.sub(r0);
      const uu=u0.lengthSq(),uv0=u0.dot(v0),vv=v0.lengthSq(),det=uu*vv-uv0*uv0;
      // Rest strand parameters are immutable, even when the skin deforms.
      const length=(this.length(ids[0])+this.length(ids[1])+this.length(ids[2]))/3;
      // The root is the triangle centroid, not its first indexed corner.
      // Use the same barycentric weights for the authored flow as the root.
      const groomAtRoot=k=>(ids.reduce((sum,id)=>sum+data.bytes[id*6+k],0)/3-127.5)/127.5;
      const lateral=groomAtRoot(4),vertical=groomAtRoot(5);
      this.cardVertices.push({ids,u0,v0,uu,uv:uv0,vv,det,length,lateral,vertical});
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
    this.field.reset();this.load.value.set(0,0);this.state.array.fill(0);this.state.clearUpdateRanges();
    // An empty range would mean full upload only until the next update adds
    // a sparse range. Keep reset pending even when there is no intervening draw.
    this.state.addUpdateRange(0,this.state.array.length);this.state.needsUpdate=true;
    this.previousPelvis=null;this.tail.forEach(v=>v.set(0,0,0));
  }
  length(i){return this.data.bytes[i*6+1]/255*.012*LENGTH;}
  syncSkin(){
    // CPU sampling must see the same joint world matrices and attached bind inverse
    // as the next GPU draw. updateWorldMatrix on the mesh alone does neither.
    this.rig.actor.parent?.updateWorldMatrix(true,false);
    this.rig.actor.updateMatrixWorld(true);
    this.skinStamp++;
  }
  sampler(mesh=this.mesh){
    if(!this.skinSamplers.has(mesh))this.skinSamplers.set(mesh,new CoatSkin(mesh));
    const sampler=this.skinSamplers.get(mesh);sampler.update(this.skinStamp);return sampler;
  }
  vertex(i,out,depth=0,sampler=this.sampler()){
    const {mesh}=this;
    out.fromBufferAttribute(mesh.geometry.attributes.position,i);
    if(depth)out.addScaledVector(local.fromBufferAttribute(mesh.geometry.attributes.normal,i),-depth);
    return sampler.point(i,out,out.x,out.y,out.z);
  }
  rootZ(i){return this.sampler().z(i);}
  skinNormalZ(i){
    local.fromBufferAttribute(this.mesh.geometry.attributes.normal,i);
    return this.sampler().point(i,local,local.x,local.y,local.z,true).normalize().z;
  }
  surface(cn, deformed=false){
    const vs=cn.vertices;
    const sampler=this.sampler();
    this.vertex(vs[0],a,deformed?this.state.getX(vs[0]):0,sampler);
    this.vertex(vs[1],b,deformed?this.state.getX(vs[1]):0,sampler);
    this.vertex(vs[2],c,deformed?this.state.getX(vs[2]):0,sampler);
    n.crossVectors(edge.subVectors(b,a),x.subVectors(c,a)).normalize();
    center.copy(a).multiplyScalar(cn.bary[0]).addScaledVector(b,cn.bary[1]).addScaledVector(c,cn.bary[2]);
    if(deformed){
      // Interpolate first, then use the same normal thickness as the visible
      // strand. Full strand length includes its lean along the surface.
      const length=vs.reduce((s,i,k)=>s+this.length(i)*cn.bary[k],0);
      const compression=vs.reduce((s,i,k)=>s+this.state.getY(i)*cn.bary[k],0);
      center.addScaledVector(n,furNormalThickness(compressedFurLength(length,compression),compression));
    }
    return {p:center.clone(),normal:n.clone()};
  }
  updateLoad(goal,dt){
    if(dt<=0)return;
    for(let i=0;i<2;i++){
      const old=this.load.value.getComponent(i);
      this.load.value.setComponent(i,visualPawLoad(old,goal[i],dt));
    }
  }
  update(t,paws){
    const field=this.field;
    const changed=field.step(t,paws);
    this.floorState ??= new Float32Array(this.floor.length);
    if(changed.length===0 && this.lastFloor===t)return;
    const dt=Math.max(0,t-(this.lastFloor??t-1000/120));
    this.lastFloor=t;
    const attack=2**(-dt/35),release=2**(-dt/110);
    this.floor.forEach((i,k)=>{
      // Vertical clearance needs only the exact Z component of the skinned root.
      const d=this.rootZ(i),len=Math.max(.02,this.length(i));
      const down=d<len ? Math.max(0,-this.skinNormalZ(i)) : 0;
      const p=down>.1 ? clamp(1-Math.max(0,d)/(len*down)) : 0;
      this.floorState[k]=p+(this.floorState[k]-p)*(p>this.floorState[k]?attack:release);
    });
    const set=(i,compression)=>{
      const depth=field.depth(i),y=field.slope[i*2],z=field.slope[i*2+1];
      if(Math.abs(this.state.getX(i)-depth)+Math.abs(this.state.getY(i)-compression)+Math.abs(this.state.getZ(i)-y)+Math.abs(this.state.getW(i)-z)<1e-6)return;
      this.state.setXYZW(i,depth,compression,y,z);this.state.addUpdateRange(i*4,4);
    };
    for(const i of changed)set(i,field.compression[i]);
    this.floor.forEach((i,k)=>set(i,Math.max(field.compression[i],this.floorState[k])));
    if(this.state.updateRanges.length){
      compactCoatRanges(this.state.updateRanges);
      this.state.needsUpdate=true;
    }
  }
  soleZ(name){
    let z=Infinity;
    for(const [mesh,vertices] of this.soles.get(name)){
      // All vertices use the same pose and matrix table. Resolve the
      // sampler once per mesh, not inside each sole clearance trial.
      const skin=this.sampler(mesh);
      z=Math.min(z,skin.minZ(vertices));
    }
    return z;
  }
  floorPose(mode){
    // Only ease the visible soles above the ground plane. This is post-pose
    // presentation; do not move match coordinates or change a recorded file.
    const combat=mode==='battle'||mode==='paused';
    if(!combat&&mode!=='intro'&&mode!=='regroup'&&mode!=='finish'&&mode!=='result')return;
    this.syncSkin();
    for(const n of combat?['HL','HR']:['FL','FR','HL','HR']){
      const z=this.soleZ(n);
      if(z>=0)continue;
      const limb=this.rig.limbs[n],p=padWorld(limb);
      // Align the sole around its retained support point before lifting the
      // leg. The authored head-down bite pitches the toe below that point.
      const basis=limb.tip.parent.getWorldQuaternion(new T.Quaternion());
      const authored=limb.tip.quaternion.clone();
      let best=authored,bestZ=z;
      const axis=new T.Vector3(0,1,0).applyQuaternion(this.rig.actor.getWorldQuaternion(new T.Quaternion())).applyQuaternion(basis.invert());
      const trial=new T.Quaternion();
      const at=angle=>{
        limb.tip.quaternion.copy(trial.setFromAxisAngle(axis,angle)).multiply(authored);
        this.syncSkin();
        return this.soleZ(n);
      };
      if(z<-.20){
        const pos=at(.04),neg=at(-.04);
        const direction=pos>=neg?1:-1;
        const derivative=Math.max(.001,Math.max(pos,neg)-z)/.04;
        const angle=direction*clamp(-z/derivative,0,.38);
        const now=at(angle);
        if(now>bestZ){bestZ=now;best=limb.tip.quaternion.clone();}
      }
      limb.tip.quaternion.copy(best);
      pin(limb,p);
      this.syncSkin();
      const penetration=this.soleZ(n);
      if(penetration<0){
        p.z+=Math.min(-penetration+.006,LENGTH*.026);
        pin(limb,p);
        this.syncSkin();
      }
    }
  }
  clearForearms(){
    // At the end of a bite follow the authored palm, but roll the
    // elbow while the forearm (not the sole) would enter the floor.
    // In combat the forearms are controlled only by the paw solver.
    this.syncSkin();
    for(const [name,parts] of this.forearmSurface){
      const min=()=>{
        let value=Infinity;
        for(const [mesh,vertices] of parts){
          const skin=this.sampler(mesh);
          value=Math.min(value,skin.minZ(vertices));
        }
        return value;
      };
      const base=min();
      if(base>=-.025)continue;
      const limb=this.rig.limbs[name], bones=[limb.upper,limb.lower,limb.tip];
      const saved=bones.map(b=>b.quaternion.clone()), pad=padWorld(limb);
      const at=angle=>{
        for(let i=0;i<bones.length;i++)bones[i].quaternion.copy(saved[i]);
        if(angle)pin(limb,pad,angle);
        this.syncSkin();
        const gap=min();
        // Do not let a floor correction move a planted palm or put its toes below ground.
        if(padWorld(limb).distanceTo(pad)>.02||this.soleZ(name)<-.025)return -Infinity;
        return gap;
      };
      let best=0,bestZ=base;
      for(const a of [.10,-.10,.20,-.20,.30,-.30,.42,-.42,.54,-.54,.66,-.66]){
        const value=at(a);
        if(value>bestZ){best=a;bestZ=value;}
        if(value>=0)break;
      }
      if(bestZ>=0){
        let low=0,high=best;
        for(let n=0;n<5;n++){
          const mid=(low+high)/2;
          if(at(mid)>=0)high=mid;
          else low=mid;
        }
        best=high;
      }
      at(best);
    }
  }
  tailMinimumZ(){
    let min=Infinity;
    for(const [mesh,vertices] of this.tailSurface){
      const sampler=this.sampler(mesh);
      min=Math.min(min,sampler.minZ(vertices));
    }
    return min;
  }
  clearRejoinTail(){
    // Slerping two valid poses can still arc the tail through the floor.
    // Correct only the interpolated presentation, not the source motion.
    this.syncSkin();
    if(this.tailMinimumZ()>=0)return;
    const base=this.rig.byName.tail0;
    const direction=this.rig.byName.tail2.getWorldPosition(V()).sub(base.getWorldPosition(V()));
    const axis=V().set(direction.y,-direction.x,0);
    if(axis.lengthSq()<1e-6)return;
    axis.normalize().applyQuaternion(base.parent.getWorldQuaternion(new T.Quaternion()).invert());
    const authored=base.quaternion.clone(),trial=new T.Quaternion();
    const at=angle=>{
      base.quaternion.copy(trial.setFromAxisAngle(axis,angle)).multiply(authored);
      this.syncSkin();
      return this.tailMinimumZ();
    };
    let low=0,high=8*Math.PI/180;
    const goal=.006;
    if(at(high)<goal){base.quaternion.copy(authored);return;}
    for(let i=0;i<9;i++){
      const mid=(low+high)/2;
      if(at(mid)>=goal)high=mid;else low=mid;
    }
    at(high);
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
    const original=this.tail.map((_,j)=>this.rig.byName['tail'+j].quaternion.clone());
    const minTailZ=()=>{
      this.syncSkin();
      return this.tailMinimumZ();
    };
    const floorLimit=Math.min(0,minTailZ());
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
    if(minTailZ()<floorLimit-1e-4){
      // Keep the safe fraction of the existing flex instead of abruptly
      // dropping the whole secondary motion when a side vertex meets the floor.
      // Raw pose is a safe lower bound relative to its own penetration.
      const bones=original.map((_,j)=>this.rig.byName['tail'+j]);
      const posed=bones.map(b=>b.quaternion.clone());
      const blend=u=>bones.forEach((b,j)=>b.quaternion.copy(original[j]).slerp(posed[j],u));
      let safe=0, unsafe=1;
      for(let pass=0;pass<6;pass++){
        const mid=(safe+unsafe)/2;
        blend(mid);
        if(minTailZ()>=floorLimit)safe=mid;
        else unsafe=mid;
      }
      blend(safe);
    }
    if(dt>0 || !this.previousPelvis)this.previousPelvis={now,rotation};
  }
  drawCards(limit){
    this.card.visible=limit>0;
    this.card.geometry.setDrawRange(0,limit*6);
    if(!limit)return;
    const {state,rootCache,rootStamps}=this;
    const positions=this.cardP.array,normals=this.cardN.array;
    const stamp=(++this.cardStamp)>>>0;
    if(stamp===0){rootStamps.fill(0);this.cardStamp=1;}
    const current=this.cardStamp>>>0;
    this.syncSkin();
    const sampler=this.sampler();
    const point=(id,out)=>{
      if(rootStamps[id]!==current){
        this.vertex(id,rootCache[id]??=V(),state.getX(id),sampler);
        rootStamps[id]=current;
      }
      out.copy(rootCache[id]);
    };
    for(let i=0;i<limit;i++){
      const {ids:[ia,ib,ic],u0,v0,uu,uv,vv,det,length,lateral,vertical}=this.cardVertices[i];
      point(ia,a);point(ib,b);point(ic,c);
      center.copy(a).add(b).add(c).multiplyScalar(1/3);
      n.crossVectors(edge.subVectors(b,a),x.subVectors(c,a)).normalize();
      const slideSide=(state.getZ(ia)+state.getZ(ib)+state.getZ(ic))/3;
      const slideUp=(state.getW(ia)+state.getW(ib)+state.getW(ic))/3;
      f.set(1,lateral+slideSide,vertical+slideUp);
      // Lift the authored direction into the posed triangle's tangent basis, not
      // the body transform alone; a bent wrist needs the same groom rotation.
      const uf=f.dot(u0),vf=f.dot(v0);
      if(det>1e-8)f.copy(edge).multiplyScalar((uf*vv-vf*uv)/det).addScaledVector(x,(vf*uu-uf*uv)/det);
      else f.copy(edge);
      f.addScaledVector(n,-f.dot(n));
      if(f.lengthSq()<.00001)f.copy(edge);
      f.normalize();
      const pressure=(state.getY(ia)+state.getY(ib)+state.getY(ic))/3;
      const len=compressedFurLength(length,pressure);
      tip.copy(center).addScaledVector(n,furNormalThickness(len,pressure)).addScaledVector(f,len*(.64+.34*pressure));
      edge.crossVectors(n,f).normalize().multiplyScalar(.18+len*.16);
      // Test the lower edge of the tapered strip, not just its centerline.
      // Keep both roots attached to the posed skin. If both are above the
      // plane, lay the entire tip onto it instead of burying one corner.
      if(center.z>=0){
        // Contact can straddle the floor even with an attached root centre.
        // Keep the centre on the posed skin and lay the cross-strip flat until
        // both root corners reach the plane. Do not translate the card.
        const rimZ=Math.abs(edge.z);
        if(rimZ>center.z){
          const oldWidth=edge.length();
          edge.z*=center.z/rimZ;
          const horizontal=Math.hypot(edge.x,edge.y);
          const wider=Math.sqrt(Math.max(0,oldWidth*oldWidth-edge.z*edge.z));
          if(horizontal>1e-6){edge.x*=wider/horizontal;edge.y*=wider/horizontal;}
          else{edge.x=wider;edge.y=0;}
        }
        layFloorTip(tip,center,edge,f);
      }
      local.crossVectors(edge,x.subVectors(tip,center)).normalize();
      for(let k=0;k<4;k++){
        const from=k<2?center:tip, scale=(k%2?1:-1)*(k<2?1:.19), dest=i*12+3*k;
        positions[dest]=from.x+edge.x*scale;
        positions[dest+1]=from.y+edge.y*scale;
        positions[dest+2]=from.z+edge.z*scale;
        normals[dest]=local.x;
        normals[dest+1]=local.y;
        normals[dest+2]=local.z;
      }
    }
    for(const attr of [this.cardP,this.cardN]){
      attr.clearUpdateRanges();attr.addUpdateRange(0,limit*12);attr.needsUpdate=true;
    }
  }
}
export class DuelCoat {
  constructor(rigs,data,scene){this.actors=rigs.map(r=>new ActorCoat(r,data,scene));this.contacts=data.layout.contacts;this.graphs=this.contacts.map(c=>makeCorridor(this.actors[0].mesh,data.bytes,c));this.quality=new CoatQuality();this.reset();}
  reset(){this.t=0;this.last=null;this.mode=null;this.before=null;this.prior=new Map();this.active=new Map();this.contacting=new Set();this.actors.forEach(a=>{a.reset();a.lastFloor=null;a.floorState?.fill(0);});this.quality.reset();}
  beforePin(){this.before=this.actors.map(a=>this.contacts.map(c=>padWorld(a.rig.limbs[c.name])));}
  apply(mode,elapsed,match){
    const keyed=mode==='battle'||mode==='paused';
    const time=keyed?match.now:elapsed;
    const family=keyed?'battle':mode==='result'?'finish':mode;
    const dt=this.mode===family && mode!=='paused' ? clamp(time-this.last,0,250):0;
    if(this.mode!==family){
      this.actors.forEach(a=>{a.previousPelvis=null;});
      if(!keyed){
        // The body can keep the visible fur decay after the match, but the
        // four surface anchors no longer represent physical paw contacts.
        this.contacting.clear();this.active.clear();this.prior.clear();this.before=null;
      }
    }
    this.mode=family;this.last=time;this.t+=dt;
    const biting=(mode==='finish'||mode==='result')&&elapsed>=1460;
    this.actors.forEach(a=>{
      a.floorPose(mode);
      if(biting)a.clearForearms();
      if(mode==='regroup')a.clearRejoinTail();
      a.setTail(this.t,dt);a.syncSkin();
    });
    const targets=[[],[]], effort=[[0,0],[0,0]], links=[];
    if(keyed)for(const [role,a] of this.actors.entries()){
      const other=this.actors[1-role];
      // Both paws sample the same receiver pose, before either wrist is pinned.
      let inverse;
      for(const [k,cn] of this.contacts.entries()){
        const paw=match.paws[role][k], limb=a.rig.limbs[cn.name], key=role*2+k;
        const surface=other.surface(cn), pad=padWorld(limb), gap=pad.distanceTo(surface.p);
        const isHeld=this.contacting.has(key);
        const threshold=LENGTH*(isHeld?.006:.003);
        if(paw.mode==='regrip'||gap>threshold){if(mode!=='paused'){this.prior.delete(key);this.active.delete(key);this.contacting.delete(key);}continue;}
        if(mode!=='paused')this.contacting.add(key);
        const raw=this.before?.[role]?.[k]??pad;
        const graph=this.graphs[k];
        inverse??=other.rig.actor.matrixWorld.clone().invert();
        const relative=raw.clone().applyMatrix4(inverse).sub(surface.p.clone().applyMatrix4(inverse));
        let previous=this.prior.get(key);
        if(!previous)previous={rest:relative,last:relative};
        const localShift=relative.clone().sub(previous.rest);
        const shift=localShift.clone().transformDirection(other.rig.actor.matrixWorld).multiplyScalar(localShift.length());
        shift.addScaledVector(surface.normal,-shift.dot(surface.normal));
        shift.clampLength(0,LENGTH*.028);
        const goal=surface.p.clone().add(shift);
        // Reproject only on the connected strip; a far reachable point must not yank the
        // wrist out of the authored pose. The old pin remains the neutral fallback.
        const cache=new Map(), sampler=other.sampler();
        const posed=i=>cache.get(i)??cache.set(i,other.vertex(i,V(),0,sampler)).get(i);
        const projected=projectContact(graph,posed,goal,this.active.get(key)?.face,surface.p);
        const contact=mode==='paused'?(this.active.get(key)??cn):projected;
        const travel=relative.clone().sub(previous.last);
        if(mode!=='paused'&&(dt>0||!this.prior.has(key))) {
          this.prior.set(key,{rest:previous.rest,last:relative});
          this.active.set(key,contact);
        }
        const slide=trackedSlide(contact.vertices.map(i=>graph.rest[i]),contact.vertices.map(posed),
          travel,other.rig.actor.matrixWorld,dt);
        const pressure=contactPressure(match,role,k);
        if(paw.mode!=='guard')effort[role][k]=clamp((pressure-.15)/.7);
        if(pressure>0)targets[1-role].push({...contactPatch(graph,contact),pressure,slide:slide.map(axis=>clamp(axis,-1,1))});
        links.push({role,cn:contact,limb});
      }
    }
    if(mode!=='paused')this.actors.forEach((a,i)=>{a.update(this.t,targets[i]);a.updateLoad(effort[i],dt);});
    // The other wrist passes can move the receiver's skinned contact patch. An
    // eligible palm must not be dropped when the target crosses the per-pass
    // correction limit by a fraction. Preserve its full movement budget from
    // the pre-solve palm, and aim at the bounded point on the same track.
    const limit=LENGTH*.055;
    const admitted=new Map();
    for(const {role,cn,limb} of links){
      const start=padWorld(limb);
      if(start.distanceTo(this.actors[1-role].surface(cn,true).p)<limit)admitted.set(limb,start);
    }
    for(let i=0;i<2;i++)for(const name of ['FR','FL'])for(const {role,cn,limb} of links){
      if(cn.name!==name)continue;
      const other=this.actors[1-role];
      const target=other.surface(cn,true).p;
      // Refuse a large visual correction if the old pose is already outside the validated range.
      const base=padWorld(limb);
      const origin=admitted.get(limb);
      if(base.distanceTo(target)<limit||origin){
        if(origin)target.sub(origin).clampLength(0,limit).add(origin);
        pin(limb,target);
        this.actors[role].syncSkin();
      }
    }
    if(mode==='battle')this.quality.sample(performance.now());
    else this.quality.reset();
    const budget=this.quality.drawBudget(dt);
    this.actors.forEach(a=>a.drawCards(budget));
  }
}
