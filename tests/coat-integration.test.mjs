import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {Scene,Vector3,Texture} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {DuelPose,unopposedGuardRelease,releaseRetreat,doubleClashPresentation} from '../src/view/duel-pose.js';
import {DuelCoat,validCoat,CoatQuality,layFloorTip} from '../src/view/coat.js';
import {LENGTH,MAX_DEPTH} from '../src/view/coat-field.js';
import {Match} from '../src/battle/match.js';
import {padWorld,patchWorld,sample,blendBattleSamples} from '../src/view/pose.js';

const base='public/assets/marmot/';
const [source,manifest,layout,bytes]=await Promise.all(['marmot-lite.glb','rig.json','coat-layout.json','coat-fields.bin'].map(f=>readFile(base+f))).then(([s,m,l,b])=>[s,JSON.parse(m),JSON.parse(l),b]);
const jsonLength=source.readUInt32LE(12),doc=JSON.parse(source.subarray(20,20+jsonLength));
// The actual buffers, indices, weights and joints are retained; Node needs no image decoder.
doc.materials.forEach(m=>delete m.pbrMetallicRoughness?.baseColorTexture);
delete doc.images; delete doc.textures;
const json=Buffer.from(JSON.stringify(doc)), padded=Buffer.alloc(Math.ceil(json.length/4)*4,32);
json.copy(padded);
const header=Buffer.from(source.subarray(0,20)), binary=source.subarray(20+jsonLength);
header.writeUInt32LE(20+padded.length+binary.length,8);header.writeUInt32LE(padded.length,12);
const file=Buffer.concat([header,padded,binary]);
const {scene:template}=await new GLTFLoader().parseAsync(file.buffer.slice(file.byteOffset,file.byteOffset+file.length),'');
const clips={};
for(const id of Object.keys({...manifest.clips,...manifest.ground})){
  const b=gunzipSync(await readFile(base+id+'.bin.gz'));
  clips[id]=new Float32Array(b.buffer,b.byteOffset,b.length/4);
}

test('asset identity, full coat and independent state are part of the real GLB path',()=>{
  const sha=createHash('sha256').update(source).digest('hex');
  assert.ok(validCoat(layout,bytes,sha));assert.ok(!validCoat(layout,bytes,'mismatch'));
  assert.equal(new Set(layout.cards).size,768);
  for(let region=0;region<6;region++)assert.ok(bytes.some((b,i)=>i%6===0&&b===region&&bytes[i+1]>0));
  const pose=new DuelPose({template,manifest,clips}), scene=new Scene();scene.add(pose.group);
  const coat=new DuelCoat(pose.rigs,{layout,bytes},scene);coat.quality.level=0;
  pose.beforeCoatPin=()=>coat.beforePin();
  const match=new Match();
  const input=[{actor:0,side:0,action:'regrip',t:0},{actor:0,side:1,action:'push',t:0},{actor:1,side:0,action:'push',t:0}];
  let max=0,maxGap=0,snapshot,held=0;
  for(let t=0;t<=1100;t+=25){
    match.advanceTo(t,t===0?input:[]);
    pose.apply('battle',t,match,0);coat.apply('battle',t,match);
    for(const [role,a] of coat.actors.entries())for(const [k,contact] of layout.contacts.entries()){
      if(coat.contacting.has(role*2+k)){
        held++;
        maxGap=Math.max(maxGap,padWorld(a.rig.limbs[contact.name]).distanceTo(coat.actors[1-role].surface(coat.active.get(role*2+k)??contact,true).p)/LENGTH);
      }
    }
    for(const a of coat.actors)for(const i of a.field.live)max=Math.max(max,a.field.depth(i));
    if(t===450){
      snapshot=coat.actors.map(a=>new Float32Array(a.state.array));
      pose.apply('paused',t+5000,match,0);coat.apply('paused',t+5000,match);
      coat.actors.forEach((a,i)=>assert.deepEqual(a.state.array,snapshot[i]));
      assert.equal(coat.contacting.has(0),false);
      assert.equal(coat.contacting.has(1),true);
    }
  }
  console.log({held,maximumIndentationPercentL:100*max/LENGTH,maximumHeldGapPercentL:100*maxGap});
  assert.ok(held>0&&max>0&&max<=MAX_DEPTH&&maxGap<=.008);
  coat.reset();
  coat.actors.forEach(a=>assert.ok(a.state.array.every(v=>v===0)));
});

test('performance downgrade needs two slow windows and does not oscillate upwards',()=>{
  const q=new CoatQuality();
  for(let t=0;t<5100;t+=40)q.sample(t);
  assert.equal(q.level,256);
  for(let t=5120;t<10000;t+=16)q.sample(t);
  assert.equal(q.level,256);
});

test('density decrease is distributed across regions and stops on pause without delaying the final budget',()=>{
  for(const [from,to] of [[768,256],[256,0]]){
    for(const hz of [30,60,120]){
      const q=new CoatQuality();q.level=from;
      for(let t=0;t<5100;t+=40)q.sample(t);
      assert.equal(q.level,to);
      assert.equal(q.drawBudget(0),from);
      let value=from, t=0;
      for(;t<240;t+=1000/hz){
        const next=q.drawBudget(1000/hz);
        assert.ok(next<=value&&next>=to);
        assert.ok(value-next<=Math.ceil((from-to)*1000/hz/240)+6);
        q.reset(); // suspension resets cadence, not the displayed density.
        assert.equal(q.drawBudget(0),next);
        value=next;
      }
      assert.equal(q.drawBudget(1000/hz),to);
      q.level=768; q.reset();
      assert.equal(q.drawBudget(0),768);
    }
  }
});

test('a hit remains a short pressure pulse after the rules transition the paw to recover',async()=>{
  const {contactPressure}=await import('../src/view/coat.js');
  const m=new Match();
  m.advanceTo(500,[{actor:0,side:1,action:'push',t:0}]);
  assert.equal(m.paws[0][1].mode,'recover');
  assert.equal(contactPressure(m,0,1),1);
  assert.notEqual(contactPressure(m,0,0),1);
  assert.notEqual(contactPressure(m,1,0),1);
});

test('the pressure history window matches the full scan on four paws, including cutoff and overtime',async()=>{
  const {contactPressure}=await import('../src/view/coat.js');
  const m=new Match();
  const events=[
    {t:20000,type:'hit',actor:0,contact:0}, {t:20001,type:'counter',actor:1,contact:1},
    {t:20001,type:'clash',actor:0,contact:1}, {t:20007,type:'move',actor:null,contact:null},
  ];
  for(let t=0;t<20000;t+=50)m.events.push({t,type:'guard',actor:t%2,contact:t%2});
  const modes=['free','recover','push','guard','return','caught','regrip'];
  for(let now=20000;now<=20100;now++){
    m.now=now;
    while(events[0]?.t<=now)m.events.push(events.shift());
    for(const mode of modes)for(const role of [0,1])for(const k of [0,1]){
      Object.assign(m.paws[role][k],{mode,since:now-150});
      const contact=role===0?k:1-k;
      const impact=m.events.findLast(e=>e.contact===contact && now-e.t<90 &&
        (e.type==='clash'||(e.actor===role&&['hit','counter'].includes(e.type))));
      const expected=impact?1:({push:.15+.7*.3,guard:.35,return:.35,caught:.15})[mode]??0;
      assert.equal(contactPressure(m,role,k),expected,{now,mode,role,k});
    }
  }
  m.phase='regroup';m.overtime();
  assert.equal(m.events.length,0);
  assert.equal(contactPressure(m,0,0),0);
});

test('mirrored trial keeps winner, position, return counts and events with either rendering mode',()=>{
  const input=[{actor:0,side:1,action:'push',t:25},{actor:1,side:0,action:'guard',t:20},{actor:1,side:0,action:'up',t:600},{actor:0,side:0,action:'regrip',t:40},{actor:1,side:1,action:'push',t:40}];
  const rows=[];
  for(const mirror of [false,true])for(const hz of [30,60,120]){
    const commands=input.map(c=>mirror?{...c,actor:1-c.actor,side:1-c.side}:c);
    const expected=new Match();expected.advanceTo(30000,commands);
    const m=new Match(),pose=new DuelPose({template,manifest,clips}),scene=new Scene();scene.add(pose.group);
    const coat=new DuelCoat(pose.rigs,{layout,bytes},scene);coat.quality.level=0;
    pose.beforeCoatPin=()=>coat.beforePin();
    const tip=coat.actors.map(a=>{
      const ids=a.mesh.geometry.attributes.position;
      let best=0,x=-Infinity;
      for(let i=0;i<ids.count;i++)if(bytes[i*6]===5&&ids.getX(i)>x){best=i;x=ids.getX(i);}
      return best;
    });
    const samples=[],schedule=new Set([...Array.from({length:Math.ceil(hz*1.2)},(_,i)=>Math.round(i*1000/hz)),200,400,600,800,1000,1200]);
    let cursor=0;
    for(const t of [...schedule].sort((a,b)=>a-b)){
      const due=commands.filter((p)=>p.t>=cursor&&p.t<=t);cursor=t+1;
      m.advanceTo(t,due);pose.apply('battle',t,m,0);coat.apply('battle',t,m);
      if(t%200===0)samples.push(coat.actors.map((a,i)=>a.vertex(tip[i],a.rig.actor.position.clone()).toArray()));
    }
    m.advanceTo(30000);assert.deepEqual([m.position,m.result,m.counters,m.events],[expected.position,expected.result,expected.counters,expected.events]);
    rows.push({mirror,hz,samples});
  }
  let max=0;
  for(const {mirror,hz,samples} of rows){
    const other=rows.find(r=>r.mirror===mirror&&r.hz===120);
    samples.forEach((row,i)=>row.forEach((p,j)=>max=Math.max(max,Math.hypot(...p.map((x,k)=>x-other.samples[i][j][k]))/LENGTH)));
  }
  console.log({maximumTailDifferencePercentL:max*100});
  assert.ok(max<=.002, 'tail endpoint drift '+max*100+'% L');
});

test('sustained long draw frames downshift; resetting a suspended interval is not a sample',()=>{
  const q=new CoatQuality();
  for(let t=0;t<5900;t+=300)q.sample(t);
  assert.equal(q.level,256);
  q.reset();q.sample(60000);q.sample(60016);
  assert.equal(q.level,256);
});

test('strand roots agree with the rendered skin after moving and turning before the first draw',()=>{
  const pose=new DuelPose({template,manifest,clips}),scene=new Scene();scene.add(pose.group);
  const coat=new DuelCoat(pose.rigs,{layout,bytes},scene);
  pose.apply('intro',450,new Match(),0);
  const a=coat.actors[0];
  a.rig.actor.position.addScalar(26);
  a.rig.actor.rotateZ(.35);
  a.drawCards(256);
  scene.updateMatrixWorld(true);
  const idx=a.mesh.geometry.index;
  for(let k=0;k<256;k++){
    const f=layout.cards[k], c=a.rig.actor.position.clone().set(0,0,0);
    for(let j=0;j<3;j++)c.addScaledVector(a.vertex(idx.getX(f*3+j),c.clone()),1/3);
    const root=a.rig.actor.position.clone().fromBufferAttribute(a.cardP,4*k)
      .add(a.rig.actor.position.clone().fromBufferAttribute(a.cardP,4*k+1)).multiplyScalar(.5);
    assert.ok(c.distanceTo(root)<.0001,'detached root '+k+' '+c.distanceTo(root));
  }
});

test('each visible strand follows groom and slide at its barycentric root, independent of face winding origin',()=>{
  const pose=new DuelPose({template,manifest,clips}),scene=new Scene();scene.add(pose.group);
  const coat=new DuelCoat(pose.rigs,{layout,bytes},scene),a=coat.actors[0];
  pose.apply('intro',450,new Match(),0);
  for(const card of a.cardVertices){
    const mean=k=>(card.ids.reduce((sum,i)=>sum+bytes[i*6+k],0)/3-127.5)/127.5;
    assert.ok(Math.abs(card.lateral-mean(4))<1e-12,'rest lateral was taken from the wrong corner');
    assert.ok(Math.abs(card.vertical-mean(5))<1e-12,'rest vertical was taken from the wrong corner');
  }
  const j=a.cardVertices.findIndex(c=>c.det>1e-4);
  assert.ok(j>=0);
  const {ids,u0,v0,uu,uv,vv,det}=a.cardVertices[j];
  a.state.setXYZW(ids[0],0,0,.62,-.37);
  a.state.setXYZW(ids[1],0,0,-.21,.47);
  a.state.setXYZW(ids[2],0,0,.13,.16);
  a.drawCards(j+1);
  const first=a.cardP.array.slice(j*12,j*12+12);
  // Cycle the same three corners, not reverse their orientation. Geometry
  // and the centre's three samples are identical.
  const u=v0.clone().sub(u0),v=u0.clone().negate();
  a.cardVertices[j]={...a.cardVertices[j],ids:[ids[1],ids[2],ids[0]],u0:u,v0:v,
    uu:u.lengthSq(),uv:u.dot(v),vv:v.lengthSq(),det};
  a.drawCards(j+1);
  const next=a.cardP.array.slice(j*12,j*12+12);
  first.forEach((value,k)=>assert.ok(Math.abs(value-next[k])<.0001,'changing the first corner rotated the strand'));
});

test('contact height matches the normal thickness of the real rendered strand',()=>{
  const pose=new DuelPose({template,manifest,clips}),scene=new Scene();scene.add(pose.group);
  const coat=new DuelCoat(pose.rigs,{layout,bytes},scene),a=coat.actors[0];
  pose.apply('intro',450,new Match(),0);
  const scratch=a.rig.actor.position.clone();
  a.syncSkin();
  const j=a.cardVertices.findIndex(c=>c.det>1e-4&&c.ids.every(i=>a.vertex(i,scratch).z>30));
  assert.ok(j>=0);
  const ids=a.cardVertices[j].ids, cn={vertices:ids,bary:[1/3,1/3,1/3]};
  for(const values of [[0,0,0],[.52,.81,.66],[1,1,1]]){
    ids.forEach((id,i)=>a.state.setXYZW(id,i*.06,values[i],0,0));
    a.drawCards(j+1);
    const v=k=>scratch.clone().fromBufferAttribute(a.cardP,j*4+k);
    const root=v(0).add(v(1)).multiplyScalar(.5);
    const tip=v(2).add(v(3)).multiplyScalar(.5);
    const {p,normal}=a.surface(cn,true);
    const gap=p.clone().sub(root).dot(normal)-tip.sub(root).dot(normal);
    assert.ok(Math.abs(gap)<.0001,'virtual contact exceeds rendered strand by '+gap+' model units');
  }
});

test('protected surface mask is dry and no strand bridges an excluded vertex',()=>{
  const protectedVertices=new Set(layout.protected.map(([i])=>i));
  for(const face of [342,9403,9534,9547])
    assert.ok(!layout.cards.includes(face),'posed strand crosses the mouth detail mesh: '+face);
  assert.ok(protectedVertices.size>0);
  assert.deepEqual([...new Set(layout.protected.map(([,kind])=>kind))].sort(),[1,2,3,4,5]);
  const pose=new DuelPose({template,manifest,clips}),scene=new Scene();scene.add(pose.group);
  const coat=new DuelCoat(pose.rigs,{layout,bytes},scene), index=coat.actors[0].mesh.geometry.index;
  for(const face of layout.cards) for(let k=0;k<3;k++)assert.ok(!protectedVertices.has(index.getX(face*3+k)));
  for(const graph of coat.graphs)for(const {vertices} of graph.corridor)for(const i of vertices)assert.ok(!protectedVertices.has(i));
});

test('the dorsal coat does not hard-flip across the centreline',()=>{
  const pose=new DuelPose({template,manifest,clips}),scene=new Scene();scene.add(pose.group);
  const coat=new DuelCoat(pose.rigs,{layout,bytes},scene);
  const {index,attributes:{position,normal}}=coat.actors[0].mesh.geometry;
  let edges=0,max=0;
  for(let i=0;i<index.count;i+=3)for(let k=0;k<3;k++){
    const a=index.getX(i+k),b=index.getX(i+(k+1)%3),ya=position.getY(a),yb=position.getY(b);
    if(bytes[a*6]!==2||bytes[b*6]!==2||!bytes[a*6+1]||!bytes[b*6+1]||ya*yb>=0||Math.max(Math.abs(ya),Math.abs(yb))>9||
       Math.min(normal.getZ(a),normal.getZ(b))<.60)continue;
    edges++;
    max=Math.max(max,Math.hypot(bytes[a*6+4]-bytes[b*6+4],bytes[a*6+5]-bytes[b*6+5])/127.5);
  }
  assert.ok(edges>=60,'missing dorsal controls');
  assert.ok(max<.34,'hard dorsal part: '+max);
});

test('a known adjacent seam transports the barycentric contact without moving its anchor across unrelated faces',async()=>{
  const {projectContact,contactPatch}=await import('../src/view/coat-surface.js');
  const pose=new DuelPose({template,manifest,clips}),scene=new Scene();scene.add(pose.group);
  const coat=new DuelCoat(pose.rigs,{layout,bytes},scene);
  const shift=new (await import('three')).Vector3(200,-80,30);
  for(const g of coat.graphs){
    const pair=g.corridor.find(c=>g.neighbors.get(c.face)?.length);
    assert.ok(pair,'empty adjacency '+g.seed.name);
    const other=g.neighbors.get(pair.face)[0], ia=g.faces.get(other);
    const center=g.rest[ia[0]].clone().add(g.rest[ia[1]]).add(g.rest[ia[2]]).multiplyScalar(1/3);
    const projected=projectContact(g,i=>g.rest[i],center,pair.face);
    assert.equal(projected.face,other);
    assert.ok(projected.bary.every(x=>Math.abs(x-1/3)<1e-5));
    const moved=projectContact(g,i=>g.rest[i].clone().add(shift),center.clone().add(shift),pair.face);
    assert.equal(moved.face,projected.face);
    const a=contactPatch(g,projected), b=contactPatch(g,moved);
    assert.deepEqual(a.indices,b.indices);
    a.weights.forEach((p,j)=>assert.ok(Math.abs(p-b.weights[j])<1e-6));
  }
});

test('pressure stays on the same surface when either side represents the same contact edge',async()=>{
  const {contactPatch}=await import('../src/view/coat-surface.js');
  const pose=new DuelPose({template,manifest,clips}),scene=new Scene();scene.add(pose.group);
  const coat=new DuelCoat(pose.rigs,{layout,bytes},scene);
  let edges=0;
  for(const g of coat.graphs)for(const f of g.corridor)for(const next of g.neighbors.get(f.face)??[]){
    if(next<=f.face)continue;
    const keys=f.vertices.map(g.key).filter(k=>g.faces.get(next).map(g.key).includes(k));
    if(keys.length!==2)continue;
    const [a,b]=f.vertices.filter(i=>keys.includes(g.key(i)));
    if(g.rest[a].clone().add(g.rest[b]).multiplyScalar(.5).distanceTo(g.origin)>.027*LENGTH)continue;
    edges++;
    const read=(face,offset)=>{
      const vertices=g.faces.get(face);
      const {indices,weights}=contactPatch(g,{vertices,bary:vertices.map(i=>keys.includes(g.key(i))?(1-offset)/2:offset)});
      const result=new Map();
      indices.forEach((i,j)=>{
        assert.ok(bytes[i*6+1]>0,'wet protected skin');
        const k=g.key(i);result.set(k,Math.max(result.get(k)??0,weights[j]));
      });
      return result;
    };
    for(const [offset,limit] of [[0,1e-8],[1e-5,1e-4]]){
      const a=read(f.face,offset),b=read(next,offset);
      for(const k of new Set([...a.keys(),...b.keys()]))
        assert.ok(Math.abs((a.get(k)??0)-(b.get(k)??0))<=limit,'pressure snapped at '+f.face+'/'+next);
    }
  }
  assert.ok(edges>=70);
});

test('sampled game phases: compare feet/pad slip and tail clearance with the same pose before effects',()=>{
  const pose=new DuelPose({template,manifest,clips}),scene=new Scene();scene.add(pose.group);
  const coat=new DuelCoat(pose.rigs,{layout,bytes},scene);coat.quality.level=0;
  pose.beforeCoatPin=()=>coat.beforePin();
  const m=new Match();
  const snapshots=[];
  const fixed=['FL','FR','HL','HR'];
  const refs=new Map();
  let maxSlip=0, maxTailIncrease=0;
  for(const [mode,stop] of [['home',900],['intro',3000],['battle',1600],['regroup',1200],['finish',2600],['result',200]]) {
    if(mode==='finish'){m.advanceTo(60000);if(!m.result){m.overtime();m.advanceTo(8000);}}
    const out={mode,minimumPad:Infinity,minimumRim:Infinity,minimumTail:Infinity,minimumSole:Infinity,rawMinimumSole:Infinity};
    for(let t=0;t<=stop;t+=40){
      if(mode==='battle')m.advanceTo(t,t===0?[0,1].flatMap(actor=>[0,1].map(side=>({actor,side,action:'push',t:0}))):[]);
      pose.apply(mode,t,m,0);
      const mins=coat.actors.map(a=>{a.syncSkin();return a.tailMinimumZ();});
      for(const a of coat.actors)for(const name of fixed)out.rawMinimumSole=Math.min(out.rawMinimumSole,a.soleZ(name));
      coat.apply(mode,t,m);
      coat.actors.forEach((a,role)=>{
        const v=a.rig.actor.position.clone();
        const tail=a.tailMinimumZ();
        maxTailIncrease=Math.max(maxTailIncrease,Math.min(0,mins[role])-tail);
        out.minimumTail=Math.min(out.minimumTail,tail);
        for(const [i,leg] of fixed.entries()){
          out.minimumSole=Math.min(out.minimumSole,a.soleZ(leg));
          const pad=padWorld(a.rig.limbs[leg]);
          out.minimumPad=Math.min(out.minimumPad,pad.z);
          const foot=i>=2?pose.footstep(i-2,t):null;
          if(mode==='battle'&&i>=2&&Math.abs(foot.z)<1e-4){
            const key=role+'-'+leg, prior=refs.get(key)??pad;
            maxSlip=Math.max(maxSlip,Math.hypot(pad.x-prior.x,pad.y-prior.y));
            refs.set(key,prior);
          }else refs.delete(role+'-'+leg);
        }
        for(let k=0;k<a.floor.length;k++){
          const i=a.floor[k];
          if(bytes[i*6]!==5)out.minimumRim=Math.min(out.minimumRim,a.vertex(i,v,a.state.getX(i)).z);
        }
      });
    }
    snapshots.push(out);
  }
  console.log('Ground samples (model units):',JSON.stringify({snapshots,maxTailIncrease,plantedSlipPercentL:maxSlip/LENGTH*100}));
  for(const row of snapshots){
    for(const key of ['minimumTail','minimumRim','minimumPad','minimumSole']){
      assert.ok(Number.isFinite(row[key])&&row[key]>=-1e-4,JSON.stringify(row));
    }
  }
  assert.ok(maxTailIncrease<.0002);
  assert.ok(maxSlip<=LENGTH*.005);
});

test('multiple attacks migrate and remain aligned on both actors and sides in the mixed game pose',()=>{
  const rows=[];
  for(const mirror of [false,true])for(const round of [0,1]){
    const pose=new DuelPose({template,manifest,clips}),scene=new Scene();scene.add(pose.group);
    const coat=new DuelCoat(pose.rigs,{layout,bytes},scene);coat.quality.level=0;
    pose.beforeCoatPin=()=>coat.beforePin();
    const m=new Match();
    const releases=[[0,0,'push',0],[1,1,'guard',0],[0,1,'regrip',80],[1,1,'up',270],
      [1,0,'push',910],[0,1,'push',910],[0,0,'push',1150],[1,1,'push',1150]];
    const commands=releases.map(([actor,side,action,t])=>({actor:mirror?1-actor:actor,side:mirror?1-side:side,action,t}));
    const visited=new Map();let maxGap=0;
    for(let t=0;t<=2200;t+=20){
      m.advanceTo(t,commands.filter(c=>c.t>t-20&&c.t<=t));
      pose.apply('battle',t,m,round);coat.apply('battle',t,m);
      for(const [key,c] of coat.active){
        const r=Math.floor(key/2),a=coat.actors[r],other=coat.actors[1-r];
        maxGap=Math.max(maxGap,padWorld(a.rig.limbs[c.name]).distanceTo(other.surface(c,true).p)/LENGTH);
        const set=visited.get(key)??new Set();set.add(c.face);visited.set(key,set);
      }
      for(const a of coat.actors){
        for(const [i] of layout.protected)assert.equal(a.field.pressure[i],0);
      }
    }
    rows.push({mirror,round,gapPercentL:maxGap*100,faces:[...visited].map(([k,ids])=>[k,ids.size])});
  }
  console.log('Mixed tracking:',JSON.stringify(rows));
  for(const row of rows){
    assert.equal(row.faces.length,4);
    assert.ok(row.faces.some(([,n])=>n>1));
    assert.ok(row.gapPercentL<=.8,JSON.stringify(row));
  }
});

test('floor contact rolls only the intersecting taper forward without pulling the skin root or shortening fur',()=>{
  for(const direction of [-1,1])for(const width of [0,.35]){
    const root=new Vector3(7,-3,.44),edge=new Vector3(0,.15,width);
    const raw=new Vector3(7+.62*direction,-2.72,-.91),tip=raw.clone();
    const groom=new Vector3(direction,0,0);
    const unchangedRoot=root.clone();
    assert.equal(layFloorTip(tip,root,edge,groom),true);
    assert.ok(tip.z-.19*Math.abs(edge.z)>=0);
    assert.ok(Math.abs(tip.distanceTo(root)-raw.distanceTo(root))<1e-12);
    assert.ok(direction*(tip.x-raw.x)>0);
    assert.deepEqual(root,unchangedRoot);
    assert.deepEqual(edge,new Vector3(0,.15,width));
    const recovered=raw.clone().add(new Vector3(0,0,2));
    const clear=recovered.clone();
    assert.equal(layFloorTip(recovered,root,edge,groom),false);
    assert.deepEqual(clear,recovered);
    const boundary=new Vector3(7+.62*direction,-2.72,.19*Math.abs(edge.z)-1e-7);
    const prior=boundary.clone();
    assert.equal(layFloorTip(boundary,root,edge,groom),true);
    assert.ok(boundary.distanceTo(prior)<1e-6);
  }
});

test('ground response does not bend a strand merely because its root is near the ground',()=>{
  const pose=new DuelPose({template,manifest,clips}),scene=new Scene();scene.add(pose.group);
  const coat=new DuelCoat(pose.rigs,{layout,bytes},scene),actor=coat.actors[0];
  pose.apply('intro',200,new Match(),0);
  actor.syncSkin();
  const src=actor.skinNormalZ.bind(actor);
  // Reverse only the posed normal fed to the ground test. A root on the
  // floor then remains dry. Measure the same root/distance with its usual
  // downward normal restored; an upward point must not get the same response.
  const len=actor.length(actor.floor[0]);
  assert.ok(len>0);
  const choose=actor.floor[0],sample=actor.rootZ.bind(actor);
  actor.floor=[choose];
  actor.rootZ=()=>0;
  actor.skinNormalZ=()=>1;
  actor.update(0,[]);actor.update(300,[]);
  assert.equal(actor.state.getY(choose),0);
  actor.skinNormalZ=()=>-1;
  actor.update(600,[]);
  assert.ok(actor.state.getY(choose)>.9);
  actor.rootZ=sample;actor.skinNormalZ=src;
});

test('batched coat sampling matches native Three skinning after two independent poses and translations',async()=>{
  const {Vector3}=await import('three');
  const pose=new DuelPose({template,manifest,clips}),scene=new Scene();scene.add(pose.group);
  const coat=new DuelCoat(pose.rigs,{layout,bytes},scene), match=new Match();
  for(const [phase,t,yaw] of [['intro',450,.31],['battle',850,-.24]]){
    match.advanceTo(t,[]);
    pose.apply(phase,t,match,0);
    for(const [role,a] of coat.actors.entries()){
      a.rig.actor.rotateZ((role?1:-1)*yaw);
      a.rig.actor.position.add(new Vector3(role*80-30,21,-3));
      a.syncSkin();
      a.rig.actor.traverse(mesh=>{
        if(!mesh.isSkinnedMesh)return;
        const {position,normal}=mesh.geometry.attributes;
        const samples=[];
        const skin=a.sampler(mesh);
        for(let i=role;i<position.count;i+=31){
          samples.push(i);
          const point=new Vector3().fromBufferAttribute(position,i);
          const native=mesh.applyBoneTransform(i,point.clone()).applyMatrix4(mesh.matrixWorld);
          assert.ok(a.sampler(mesh).point(i,new Vector3(),point.x,point.y,point.z).distanceTo(native)<2e-5);
          assert.ok(Math.abs(a.sampler(mesh).z(i)-native.z)<2e-5);
          if(mesh!==a.mesh)continue;
          const shifted=point.clone().addScaledVector(new Vector3().fromBufferAttribute(normal,i),-.53);
          const pressed=mesh.applyBoneTransform(i,shifted).applyMatrix4(mesh.matrixWorld);
          assert.ok(a.vertex(i,new Vector3(),.53).distanceTo(pressed)<2e-5);
        }
        const expected=samples.reduce((min,i)=>Math.min(min,skin.z(i)),Infinity);
        assert.equal(skin.minZ(samples),expected);
        assert.equal(skin.minZ([]),Infinity);
        const packed=skin.raw;
        try{
          // Other accessors can be normalised or interleaved. Verify that
          // the generic path agrees without trusting packed storage.
          const poseQueries=samples.map(i=>{
            const point=new Vector3().fromBufferAttribute(position,i);
            const vec=new Vector3().fromBufferAttribute(normal,i);
            return {point,vec,p:skin.point(i,new Vector3(),...point).toArray(),
              n:skin.point(i,new Vector3(),...vec,true).toArray(),z:skin.z(i)};
          });
          skin.raw=null;
          assert.equal(skin.minZ(samples),expected);
          for(const [k,i] of samples.entries()){
            const {point,vec,p,n,z}=poseQueries[k];
            assert.deepEqual(skin.point(i,new Vector3(),...point).toArray(),p);
            assert.deepEqual(skin.point(i,new Vector3(),...vec,true).toArray(),n);
            assert.equal(skin.z(i),z);
          }
        }finally{skin.raw=packed;}
      });
    }
  }
});

test('only the actually loaded forearm shows strain; holding, regrip, pause and reset stay independent',()=>{
  const pose=new DuelPose({template,manifest,clips}),scene=new Scene();scene.add(pose.group);
  const coat=new DuelCoat(pose.rigs,{layout,bytes},scene);coat.quality.level=0;
  pose.beforeCoatPin=()=>coat.beforePin();
  const match=new Match();
  const protectedIDs=new Set(layout.protected.map(([i])=>i));
  for(const a of coat.actors){
    const region=a.mesh.geometry.attributes.coatArm;
    for(const i of protectedIDs)assert.equal(region.getX(i)+region.getY(i),0);
    assert.ok(Array.from({length:region.count},(_,i)=>region.getX(i)).some(x=>x>.75));
    assert.ok(Array.from({length:region.count},(_,i)=>region.getY(i)).some(x=>x>.75));
  }
  for(let t=0;t<=450;t+=25){
    match.advanceTo(t,t===0?[{actor:0,side:1,action:'push',t:0},{actor:0,side:0,action:'regrip',t:0}]:[]);
    pose.apply('battle',t,match,0);coat.apply('battle',t,match);
  }
  const loaded=coat.actors.map(a=>a.load.value.toArray());
  assert.ok(loaded[0][1]>.6);
  assert.equal(loaded[0][0]+loaded[1][0]+loaded[1][1],0);
  pose.apply('paused',450,match,0);coat.apply('paused',450,match);
  assert.deepEqual(coat.actors.map(a=>a.load.value.toArray()),loaded);
  coat.reset();
  assert.deepEqual(coat.actors.map(a=>a.load.value.toArray()),[[0,0],[0,0]]);
});

test('low-rate contact can traverse connected strips without snapping to an unrelated crossing',async()=>{
  const {projectContact}=await import('../src/view/coat-surface.js');
  const {Vector3}=await import('three');
  const rest=Array.from({length:5},(_,x)=>[new Vector3(x,0,0),new Vector3(x,1,0)]).flat();
  const faces=new Map(),neighbors=new Map();
  for(let i=0;i<8;i+=2){
    faces.set(i,[i,i+1,i+2]);faces.set(i+1,[i+1,i+3,i+2]);
    neighbors.set(i,[i-1,i+1].filter(x=>x>=0));
    neighbors.set(i+1,[i,i+2].filter(x=>x<8));
  }
  // Unrelated surface directly aligned with the goal must not capture the hand.
  rest.push(new Vector3(3,0,.05),new Vector3(3,1,.05),new Vector3(4,0,.05));
  faces.set(90,[10,11,12]);neighbors.set(90,[]);
  const graph={seed:{name:'FL',face:0,vertices:faces.get(0),bary:[1,0,0]},faces,neighbors};
  const pose=i=>rest[i];
  for(const [x,y,end] of [[2.25,.42,4],[3.16,.42,6],[2.85,.81,5]]){
    const t=new Vector3(x,y,.05),p=projectContact(graph,pose,t,0,rest[0]);
    assert.equal(p.face,end);
    const recovered=p.vertices.reduce((v,i,k)=>v.addScaledVector(rest[i],p.bary[k]),new Vector3());
    assert.ok(recovered.distanceTo(new Vector3(x,y,0))<1e-6);
    assert.equal(projectContact(graph,pose,t,end,rest[0]).face,end);
  }
});

test('both corners of attached coat tips remain above floor in the recorded tie finish',()=>{
  const scene=new Scene(),pose=new DuelPose({template,manifest,clips});scene.add(pose.group);
  const coat=new DuelCoat(pose.rigs,{layout,bytes},scene);
  pose.beforeCoatPin=()=>coat.beforePin();
  coat.quality.sample=()=>{};
  const match=new Match();
  match.advanceTo(60000);
  if(!match.result){match.overtime();match.advanceTo(8000);}
  let min=Infinity,checked=0;
  for(let t=0;t<=2600;t+=20){
    pose.apply('finish',t,match,0);coat.apply('finish',t,match);
    for(const a of coat.actors)for(let i=0;i<768;i++){
      const z=(k)=>a.cardP.getZ(i*4+k);
      if(Math.min(z(0),z(1))<0)continue;
      checked++;
      min=Math.min(min,z(2),z(3));
    }
  }
  assert.ok(checked>100000);
  assert.ok(min>=-1e-4,'an attached tip corner penetrates the plane: '+min);
});


test('a side vertex of the tail does not cross the arena plane during either mirrored tie finish',()=>{
  const rows=[];
  for(const round of [0,1]){
    const pose=new DuelPose({template,manifest,clips}), scene=new Scene();scene.add(pose.group);
    const coat=new DuelCoat(pose.rigs,{layout,bytes},scene);
    pose.beforeCoatPin=()=>coat.beforePin();
    const m=new Match();m.advanceTo(60000);if(!m.result){m.overtime();m.advanceTo(8000);}
    let actual=Infinity,raw=Infinity,strands=Infinity;
    for(let t=0;t<=1200;t+=7){
      pose.apply('finish',t,m,round);
      const z=coat.actors.map(a=>{
        a.syncSkin();
        assert.ok(a.tailSurface.get(a.mesh)?.includes(5512),'lateral tail surface omitted');
        return a.tailMinimumZ();
      });
      raw=Math.min(raw,...z);
      coat.apply('finish',t,m);
      for(const a of coat.actors){
        actual=Math.min(actual,a.tailMinimumZ());
        const cards=a.cardP;
        for(let i=0;i<768;i++)if(Math.min(cards.getZ(4*i),cards.getZ(4*i+1))>=0)
          strands=Math.min(strands,cards.getZ(4*i+2),cards.getZ(4*i+3));
      }
    }
    rows.push({round,raw,actual,strands});
    assert.ok(raw>0 && actual>=-1e-4 && strands>=-1e-4,JSON.stringify(rows));
  }
  console.log('Tie finish: dense tail skin and supported strands',JSON.stringify(rows));
});

test('finish bite preserves the planted palm without burying its forearm or splitting a strand root',()=>{
  const pose=new DuelPose({template,manifest,clips}),scene=new Scene();scene.add(pose.group);
  const coat=new DuelCoat(pose.rigs,{layout,bytes},scene);
  const m=new Match();m.advanceTo(60000);if(!m.result){m.overtime();m.advanceTo(8000);}
  let maxPadDelta=0,armMin=Infinity,rootMin=Infinity;
  const frames=[1855,1981,2058,2107,2331,2485,2618,2800];
  const rows=[];
  for(const round of [0,1]){
    coat.reset();
    for(const actor of coat.actors){
      const resolve=actor.clearForearms.bind(actor);
      if(round===0)actor.clearForearms=()=>{
        const pads=['FL','FR'].map(n=>padWorld(actor.rig.limbs[n]));
        resolve();
        for(const [i,n] of ['FL','FR'].entries())maxPadDelta=Math.max(maxPadDelta,pads[i].distanceTo(padWorld(actor.rig.limbs[n])));
      };
    }
    for(const t of frames){
      pose.apply('finish',t,m,round);
      coat.apply('finish',t,m);
      for(const a of coat.actors){
        for(const parts of a.forearmSurface.values())for(const [mesh,vertices] of parts){
          const s=a.sampler(mesh);
          for(const i of vertices)armMin=Math.min(armMin,s.z(i));
        }
        for(let i=0;i<768;i++){
          for(let k=0;k<4;k++)rootMin=Math.min(rootMin,a.cardP.getZ(i*4+k));
        }
      }
    }
    rows.push({round,armMin,rootMin,maxPadDelta});
  }
  console.log('Finish bite:',JSON.stringify(rows));
  assert.ok(armMin>=-.026,JSON.stringify(rows));
  assert.ok(rootMin>=-1e-4,JSON.stringify(rows));
  assert.ok(maxPadDelta<=.02,JSON.stringify(rows));
});

test('finishing walk blends into feeding without a one-frame elbow jump',()=>{
  const pose=new DuelPose({template,manifest,clips}),scene=new Scene();scene.add(pose.group);
  const coat=new DuelCoat(pose.rigs,{layout,bytes},scene);
  const m=new Match();m.advanceTo(60000);if(!m.result){m.overtime();m.advanceTo(8000);}
  const rows=[];
  for(const round of [0,1]){
    coat.reset();
    let previous=[],jump=0;
    for(let t=1820;t<=2000;t+=7){
      pose.apply('finish',t,m,round);coat.apply('finish',t,m);
      const next=pose.rigs.flatMap(r=>['FL','FR'].map(n=>r.limbs[n].lower.getWorldPosition(r.actor.position.clone())));
      if(previous.length)next.forEach((p,i)=>{jump=Math.max(jump,p.distanceTo(previous[i]));});
      previous=next;
    }
    rows.push({round,jump});
  }
  console.log('Finish transition elbow shift (7 ms):',JSON.stringify(rows));
  assert.ok(rows.every(r=>r.jump<3),JSON.stringify(rows));
});

test('overtime animation joins both sides of the timed rejoin without jumping the rigs',()=>{
  const probes=['head','scapulaL','scapulaR','palmL','palmR','footL','footR','tail2'];
  for(const round of [0,1]) for(const lateRegrip of [false,true]){
    const pose=new DuelPose({template,manifest,clips}),scene=new Scene();scene.add(pose.group);
    const coat=new DuelCoat(pose.rigs,{layout,bytes},scene);coat.quality.level=0;
    pose.beforeCoatPin=()=>coat.beforePin();
    const m=new Match();
    const frame=(mode,t)=>{
      pose.apply(mode,t,m,round);coat.apply(mode,t,m);
      return pose.rigs.flatMap(r=>probes.map(n=>r.byName[n].getWorldPosition(new Vector3())));
    };
    if(lateRegrip)m.advanceTo(29800,[{t:29800,actor:round,side:1-round,action:'regrip'}]);
    m.advanceTo(29983);
    const play=frame('battle',29983);
    m.advanceTo(30000);
    assert.equal(m.phase,'regroup');
    const rejoin=frame('regroup',0);
    for(let t=8;t<=1248;t+=8){
      frame('regroup',t);
      for(const a of coat.actors){
        a.syncSkin();
        assert.ok(a.tailMinimumZ()>=-1e-4, 'rejoin tail is below the floor at '+t+': '+a.tailMinimumZ());
      }
    }
    const finish=frame('regroup',1249);
    m.overtime();pose.reset();coat.reset();
    const resumed=frame('battle',0);
    const max=(a,b)=>Math.max(...a.map((v,i)=>v.distanceTo(b[i])));
    assert.ok(max(play,rejoin)<1, 'entry changed pose by '+max(play,rejoin));
    // Neutral battle uses the physical coat contact envelope; non-contact
    // landmarks should not move, and palms should only settle against that
    // envelope within the unchanged G5 palm/coat allowance (0.8% L).
    for(let i=0;i<finish.length;i++){
      const name=probes[i%probes.length];
      const movement=finish[i].distanceTo(resumed[i]);
      assert.ok(movement<(name.startsWith('palm')?LENGTH*.008:1), 'exit changed '+name+' by '+movement);
    }
    assert.equal(m.phase,'overtime');
    assert.equal(m.now,0);
    assert.equal(m.limit,8000);
  }
});

test('a last-second regrip carries the last visible pose into the finish',()=>{
  const probes=['head','scapulaL','scapulaR','palmL','palmR','footL','footR','tail2'];
  for(const role of [0,1])for(const hz of [30,60,120]){
    const pose=new DuelPose({template,manifest,clips}),scene=new Scene();scene.add(pose.group);
    const coat=new DuelCoat(pose.rigs,{layout,bytes},scene);coat.quality.level=0;
    pose.beforeCoatPin=()=>coat.beforePin();
    const m=new Match();
    const frame=(mode,t)=>{
      pose.apply(mode,t,m,role);coat.apply(mode,t,m);
      return pose.rigs.flatMap(r=>probes.map(n=>r.byName[n].getWorldPosition(new Vector3())));
    };
    m.advanceTo(29550,[{actor:role,side:0,action:'push',t:29500}]);
    frame('battle',29550);
    m.advanceTo(29800,[{actor:role,side:1,action:'regrip',t:29800}]);
    frame('battle',29800);
    m.advanceTo(Math.round(30000-1000/hz));
    const last=frame('battle',m.now);
    m.advanceTo(30000);
    assert.deepEqual(m.result,{winner:role,reason:'time'});
    const first=frame('finish',0);
    const jump=Math.max(...last.map((v,i)=>v.distanceTo(first[i])));
    // Only the already-running tail response can settle at the transition.
    assert.ok(jump<.1,'finish cut '+role+' / '+hz+' Hz: '+jump);
    for(let t=1000/hz;t<400;t+=1000/hz){
      frame('finish',t);
      for(const a of coat.actors){
        a.syncSkin();
        assert.ok(a.tailMinimumZ()>=-1e-4);
        for(const paw of ['FL','FR','HL','HR']) assert.ok(a.soleZ(paw)>=-1e-4);
      }
    }
    assert.deepEqual(m.result,{winner:role,reason:'time'});
  }
});

test('walk-to-idle and intro-to-battle join without a cut in all four openings',()=>{
  const probes=['head','scapulaL','scapulaR','palmL','palmR','footL','footR','tail2'];
  for(const round of [0,1,2,3]){
    const pose=new DuelPose({template,manifest,clips}),scene=new Scene();scene.add(pose.group);
    const coat=new DuelCoat(pose.rigs,{layout,bytes},scene);coat.quality.level=0;
    pose.beforeCoatPin=()=>coat.beforePin();
    const m=new Match();
    const frame=(mode,t)=>{
      pose.apply(mode,t,m,round);coat.apply(mode,t,m);
      for(const a of coat.actors){
        a.syncSkin();
        assert.ok(a.tailMinimumZ()>=-1e-4,mode+' tail below floor at '+t);
        for(const paw of ['FL','FR','HL','HR']) assert.ok(a.soleZ(paw)>=-1e-4,mode+' sole below floor at '+t);
      }
      return pose.rigs.flatMap(r=>probes.map(n=>r.byName[n].getWorldPosition(new Vector3())));
    };
    for(let t=784;t<919;t+=8)frame('intro',t);
    const jump=(a,b)=>a.map((v,i)=>v.distanceTo(b[i]));
    const stand=jump(frame('intro',919),frame('intro',920));
    assert.ok(Math.max(...stand)<.3,'walk exit '+round+': '+Math.max(...stand));
    for(let t=2720;t<2999;t+=8)frame('intro',t);
    const start=jump(frame('intro',2999),frame('battle',0));
    for(let i=0;i<start.length;i++){
      const n=probes[i%probes.length];
      // Only palms settle onto the newly active coat/contact envelope.
      assert.ok(start[i]<(n.startsWith('palm')?LENGTH*.008:1),n+' at start: '+start[i]);
    }
    assert.equal(m.phase,'battle');
    assert.equal(m.now,0);
  }
});

test('bilateral block, single release and end of the remaining hold leave no idle pressure',async()=>{
  const {contactPressure}=await import('../src/view/coat.js');
  const rows=[];
  for(const defender of [0,1])for(const released of [0,1]){
    const attacker=1-defender,m=new Match();
    const input=[0,1].flatMap(side=>[{t:0,actor:defender,side,action:'guard'},
      {t:50,actor:attacker,side:1-side,action:'push'}]);
    input.push({t:650,actor:defender,side:released,action:'up'});
    const pose=new DuelPose({template,manifest,clips}),scene=new Scene();scene.add(pose.group);
    const coat=new DuelCoat(pose.rigs,{layout,bytes},scene);coat.quality.level=0;
    pose.beforeCoatPin=()=>coat.beforePin();
    const peak={pressure:0,tilt:0}, residual={pressure:0,tilt:0};
    let holding,block,impact;
    for(let t=0;t<=2560;t+=10){
      m.advanceTo(t,input.filter(e=>e.t>t-10&&e.t<=t));
      pose.apply('battle',t,m,0);coat.apply('battle',t,m);
      if(t===550)block=m.paws[defender].map(p=>p.mode);
      if(t===650)impact=contactPressure(m,defender,released);
      if(t===800)holding=[contactPressure(m,defender,released),contactPressure(m,defender,1-released)];
      for(const a of coat.actors)for(const i of a.field.live){
        const pressure=a.field.pressure[i],tilt=Math.hypot(a.field.slope[i*2],a.field.slope[i*2+1]);
        peak.pressure=Math.max(peak.pressure,pressure);
        peak.tilt=Math.max(peak.tilt,tilt);
        if(t===2550){residual.pressure=Math.max(residual.pressure,pressure);residual.tilt=Math.max(residual.tilt,tilt);}
      }
    }
    rows.push({defender,released,block,impact,holding,peak,residual,contacts:coat.contacting.size,
      pressurePercent:100*residual.pressure/peak.pressure,tiltPercent:100*residual.tilt/peak.tilt});
  }
  console.log('Bilateral release at 2550ms:',JSON.stringify(rows));
  for(const row of rows){
    assert.deepEqual(row.block,['return','return']);
    assert.equal(row.impact,1);
    assert.equal(row.holding[1],.35);
    assert.ok(row.contacts>0&&row.peak.pressure>0&&row.peak.tilt>0,JSON.stringify(row));
    assert.ok(row.pressurePercent<1&&row.tiltPercent<1,JSON.stringify(row));
    assert.equal(row.holding[0],0,JSON.stringify(row));
  }
});

test('match exit discards all four surface anchors without carrying them into the next pose',()=>{
  for(const path of ['regroup','finish']){
    const pose=new DuelPose({template,manifest,clips}),scene=new Scene();scene.add(pose.group);
    const coat=new DuelCoat(pose.rigs,{layout,bytes},scene);
    pose.beforeCoatPin=()=>coat.beforePin();
    const m=new Match();
    if(path==='finish') m.advanceTo(29500,[{actor:0,side:0,action:'push',t:29500}]);
    m.advanceTo(29983);pose.apply('battle',m.now,m,0);coat.apply('battle',m.now,m);
    assert.equal(coat.contacting.size,4);assert.equal(coat.active.size,4);assert.equal(coat.prior.size,4);
    m.advanceTo(30000);assert.equal(path==='finish',Boolean(m.result));
    pose.apply(path,0,m,0);coat.apply(path,0,m);
    assert.equal(coat.contacting.size,0);assert.equal(coat.active.size,0);assert.equal(coat.prior.size,0);
    assert.equal(coat.before,null);
  }
});

test('settled finish stance enters authored walking pose without a cut',()=>{
  const m=new Match();m.advanceTo(30000);m.overtime();m.advanceTo(8000);
  const pose=new DuelPose({template,manifest,clips}), scene=new Scene();scene.add(pose.group);
  const coat=new DuelCoat(pose.rigs,{layout,bytes},scene);
  const probes=['head','scapulaL','scapulaR','palmL','palmR','footL','footR'];
  for(const round of [0,1,2,3]){
    pose.reset();coat.reset();
    const frame=t=>{
      pose.apply('finish',t,m,round);coat.apply('finish',t,m);
      return pose.rigs.flatMap(r=>probes.map(n=>r.byName[n].getWorldPosition(new Vector3())));
    };
    const before=frame(1049),after=frame(1050);
    const jump=Math.max(...before.map((p,i)=>p.distanceTo(after[i])));
    assert.ok(jump<.10,'finish stance to walk '+round+' cut '+jump);
    for(let t=1051;t<=1190;t+=4){
      frame(t);
      for(const a of coat.actors)for(const leg of ['FL','FR','HL','HR']) assert.ok(a.soleZ(leg)>=-1e-4);
    }
  }
});

const GROUND_TOLERANCE=1e-4;
const assertGroundClearance=(z,diagnostic)=>{
  assert.ok(Number.isFinite(z)&&z>=-GROUND_TOLERANCE,JSON.stringify({...diagnostic,z}));
};
// Ground clearance alone accepts a rig with all of its feet in the air.
// Fixed replay guard, not a substitute for ordinary-angle contact review.
const SUPPORT_BAND=LENGTH*.002;
const PLANTED_SLIP_LIMIT=LENGTH*.005;
const assertPlantedSupport=(height,diagnostic)=>{
  assert.ok(Number.isFinite(height)&&height<=SUPPORT_BAND,JSON.stringify({...diagnostic,height,supportBand:SUPPORT_BAND}));
};
const assertPlantedDrift=(drift,diagnostic)=>{
  assert.ok(Number.isFinite(drift)&&drift<=PLANTED_SLIP_LIMIT,JSON.stringify({...diagnostic,drift,limit:PLANTED_SLIP_LIMIT}));
};
test('a fully lifted actor and a sliding support fail even if all vertices stay above the floor',()=>{
  const actorHeight=2;
  assert.doesNotThrow(()=>assertGroundClearance(actorHeight,{type:'sole'}));
  assert.throws(()=>assertPlantedSupport(actorHeight,{type:'floating support'}),/floating support/);
  assert.throws(()=>assertPlantedSupport(Infinity,{type:'invalid support measurement'}),/invalid support measurement/);
  assert.throws(()=>assertPlantedDrift(LENGTH*.005+1e-4,{type:'sliding support'}),/sliding support/);
  for(const h of [0,.14,SUPPORT_BAND])assert.doesNotThrow(()=>assertPlantedSupport(h,{type:'supported'}));
  assert.doesNotThrow(()=>assertPlantedDrift(0,{type:'still support'}));
});
test('ground clearance rejects finite below-floor tail, rim and fur data',()=>{
  for(const [type,z] of [['tail',-.2],['rim',-.3],['furCorner',-.001],['sole',NaN]]){
    assert.throws(()=>assertGroundClearance(z,{type}),new RegExp(type));
  }
  for(const z of [-GROUND_TOLERANCE,0,1])assert.doesNotThrow(()=>assertGroundClearance(z,{type:'rim'}));
});

test('after a mirrored bilateral counter every loaded palm keeps its target through repeated skin pinning',()=>{
  const sampleHz=[30,60,120];
  let caughtFrames=0, loadedFrames=0,counters=0, maxGap=0;
  for(const hz of sampleHz)for(const defender of [0,1])for(const release of [0,1])for(const round of [0,1]){
    const p=new DuelPose({template,manifest,clips}),scene=new Scene();scene.add(p.group);
    const coat=new DuelCoat(p.rigs,{layout,bytes},scene),m=new Match();
    coat.quality.sample=()=>{};p.beforeCoatPin=()=>coat.beforePin();
    const commands=[0,1].flatMap(side=>[
      {t:0,actor:defender,side,action:'guard'},
      {t:50,actor:1-defender,side:1-side,action:'push'},
    ]).concat({t:650,actor:defender,side:release,action:'up'});
    for(let frame=0;frame<=Math.floor(.9*hz);frame++){
      const t=Math.round(frame*1000/hz), from=frame?m.now:-1;
      m.advanceTo(t,commands.filter(cmd=>cmd.t>from&&cmd.t<=t));
      p.apply('battle',t,m,round);coat.apply('battle',t,m);
      for(const [key,cn] of coat.active){
        const role=key>>1, side=key%2, {mode}=m.paws[role][side];
        if(!['push','guard','return','caught'].includes(mode))continue;
        const pad=padWorld(coat.actors[role].rig.limbs[cn.name]);
        const target=coat.actors[1-role].surface(cn,true).p;
        const gap=target.distanceTo(pad);
        maxGap=Math.max(maxGap,gap);loadedFrames++;if(mode==='caught')caughtFrames++;
        assert.ok(gap<=LENGTH*.008,JSON.stringify({hz,defender,release,round,t,role,side,mode,face:cn.face,gap}));
      }
    }
    counters+=m.events.filter(e=>e.type==='counter').length;
  }
  assert.equal(counters,24);
  assert.ok(caughtFrames>24&&loadedFrames>1000);
  console.log('Bilateral counter contact:',JSON.stringify({counters,caughtFrames,loadedFrames,maxGapPercentL:maxGap/LENGTH*100}));
});

test('mixed play and overtime keep the deformed ground surfaces clear through result',async()=>{
  // A distance tolerance in model units, not a visual or floating acceptance.
  const rows=[];
  const sample=(first,last,hz,fn)=>{
    const moments=new Set([first,last]);
    for(let i=1;first+i*1000/hz<last;i++)moments.add(Math.round(first+i*1000/hz));
    for(const t of [...moments].sort((a,b)=>a-b))fn(t);
  };
  for(const route of ['win','overtime'])for(const hz of [30,60,120])for(const round of [0,1])for(const mirror of [0,1]){
    const p=new DuelPose({template,manifest,clips}),scene=new Scene();scene.add(p.group);
    const coat=new DuelCoat(p.rigs,{layout,bytes},scene), m=new Match(), covered=new Set();
    p.beforeCoatPin=()=>coat.beforePin();
    // Fixed high budget even in CPU-only runners. Scan every visible strip corner.
    coat.quality.level=768;coat.quality.sample=()=>{};
    const row={route,hz,round,mirror,phase:{},maxLoadedGapPercentL:0};
    const input=(t,actor,side,action)=>({t,actor:actor^mirror,side:side^mirror,action});
    const plan=route==='win'?[
      input(27300,0,0,'guard'),input(27300,0,1,'guard'),
      input(27350,1,0,'push'),input(27350,1,1,'push'),input(27950,0,0,'up'),
      input(28650,0,0,'regrip'),input(29050,0,1,'push'),input(29080,1,0,'push'),
      input(29600,1,1,'guard'),input(29630,0,0,'push'),
    ]:[input(29700,0,0,'regrip'),input(29700,1,1,'regrip')];
    const probe=new Vector3();
    const feet=['FL','FR','HL','HR'];
    const expectedStages=[];
    const supportPads=new Map();
    const measured=(stage,mode,t)=>{
      if(expectedStages.at(-1)!==stage)expectedStages.push(stage);
      const stats=row.phase[stage]??={samples:0,min:{}};
      stats.samples++;
      const check=(type,z,actor,detail)=>{
        if(!stats.min[type]||z<stats.min[type].z)stats.min[type]={z,actor,t,detail};
        if(!Number.isFinite(z)||z<-GROUND_TOLERANCE)assertGroundClearance(z,{route,hz,round,mirror,stage,t,type,actor,detail});
      };
      p.apply(mode,t,m,round);coat.apply(mode,t,m);
      for(const [actor,a] of coat.actors.entries()){
        const soles=feet.map(name=>a.soleZ(name));
        soles.forEach((z,i)=>check('sole',z,actor,feet[i]));
        const standing=mode==='battle'||mode==='paused';
        const support=Math.min(...(standing?soles.slice(2):soles));
        if(!stats.maxSupport||support>stats.maxSupport.z)stats.maxSupport={z:support,t,actor,soles};
        // In combat the front limbs may legitimately both leave the turf.
        // Outside it, select the lowest of all four soles as authored.
        assertPlantedSupport(support,{route,hz,round,mirror,stage,t,actor,soles});
        for(const [side,leg] of ['HL','HR'].entries()){
          const key=actor*2+side, z=soles[2+side];
          if(!standing||z>SUPPORT_BAND||p.footstep(side,t).z>1e-4){supportPads.delete(key);continue;}
          const pad=padWorld(a.rig.limbs[leg]);
          const prev=supportPads.get(key);
          if(!prev||prev.stage!==stage){supportPads.set(key,{stage,pad,t});continue;}
          const drift=Math.hypot(pad.x-prev.pad.x,pad.y-prev.pad.y);
          if(!stats.maxPlantedDrift||drift>stats.maxPlantedDrift.drift)
            stats.maxPlantedDrift={drift,t,actor,leg,from:prev.t};
          assertPlantedDrift(drift,{route,hz,round,mirror,stage,t,actor,leg,from:prev.t});
        }
        check('tail',a.tailMinimumZ(),actor);
        let rim=Infinity,index=-1;
        for(const id of a.floor)if(bytes[id*6]!==5){
          const z=a.vertex(id,probe,a.state.getX(id)).z;
          if(z<rim){rim=z;index=id;}
        }
        check('rim',rim,actor,index);
        let corner=Infinity,vertex=-1;
        for(let i=0;i<a.card.geometry.drawRange.count/6*4;i++){
          const z=a.cardP.getZ(i);
          if(z<corner){corner=z;vertex=i;}
        }
        check('furCorner',corner,actor,vertex);
        if(stage!=='battle')continue;
        for(const [slot,c] of coat.contacts.entries()){
          const key=actor*2+slot,patch=coat.active.get(key);
          if(!patch||!['push','guard','return','caught'].includes(m.paws[actor][slot].mode))continue;
          covered.add(key);
          const gap=padWorld(a.rig.limbs[c.name]).distanceTo(coat.actors[1-actor].surface(patch,true).p);
          row.maxLoadedGapPercentL=Math.max(row.maxLoadedGapPercentL,gap/LENGTH*100);
          assert.ok(gap<=LENGTH*.008,JSON.stringify({route,hz,round,mirror,t,key,gap}));
        }
      }
    };
    if(route==='win'&&mirror===0){
      sample(0,800,hz,t=>measured('home','home',t));
      sample(0,3399,hz,t=>measured('intro','intro',t));
    }
    m.advanceTo(27290);
    let j=0;
    sample(27290,29999,hz,t=>{
      const group=[];
      while(j<plan.length&&plan[j].t<=t)group.push(plan[j++]);
      m.advanceTo(t,group);
      measured('battle','battle',t);
    });
    m.advanceTo(30000);
    if(route==='overtime'){
      assert.equal(m.phase,'regroup');
      sample(0,1249,hz,t=>measured('regroup','regroup',t));
      m.overtime();p.reset();coat.reset();
      sample(0,7999,hz,t=>{m.advanceTo(t);measured('overtime','battle',t);});
      m.advanceTo(8000);
      assert.deepEqual(m.result,{winner:null,reason:'draw'});
    }else{
      assert.equal(covered.size,4,JSON.stringify({route,hz,round,mirror,covered:[...covered],gaps:row.maxLoadedGapPercentL}));
      assert.deepEqual(m.result,{winner:mirror,reason:'time'});
      for(const type of ['counter','regrip','clash'])assert.ok(m.events.some(e=>e.type===type),type);
    }
    sample(0,2799,hz,t=>measured('finish','finish',t));
    measured('result','result',2800);
    const end=route==='overtime'?['battle','regroup','overtime','finish','result']:['battle','finish','result'];
    assert.deepEqual(expectedStages,route==='win'&&mirror===0?['home','intro',...end]:end);
    rows.push(row);
  }
  const samples=rows.reduce((n,r)=>n+Object.values(r.phase).reduce((v,x)=>v+x.samples,0),0);
  console.log('Absolute ground surface replay:',JSON.stringify({cases:rows.length,samples}));
  if(process.env.COAT_EVIDENCE){
    await mkdir(process.env.COAT_EVIDENCE,{recursive:true});
    await writeFile(join(process.env.COAT_EVIDENCE,'ground-surface-replay.json'),JSON.stringify({
      revision:process.env.COAT_REVISION??'unbound-local',units:'model units',tolerance:GROUND_TOLERANCE,supportBand:SUPPORT_BAND,plantedSlipLimit:PLANTED_SLIP_LIMIT,
      scope:'Deformed soles, support height, planted-pad drift, lower rim, tail surface and rendered strip vertices. No visual or device acceptance.',
      cases:rows.length,samples,rows
    },null,2));
  }
});

test('cached pressure topology exactly preserves ordered indices and weights at every authored face',async()=>{
  const {contactPatch}=await import('../src/view/coat-surface.js');
  const pose=new DuelPose({template,manifest,clips}), scene=new Scene();scene.add(pose.group);
  const coat=new DuelCoat(pose.rigs,{layout,bytes},scene);
  const points=[[1,0,0],[0,1,0],[0,0,1],[.5,.5,0],[0,.5,.5],[.5,0,.5],[1/3,1/3,1/3],[.10,.37,.53]];
  let compared=0;
  const ordered=createHash('sha256');
  for(const [k,g] of coat.graphs.entries()){
    const uncached={...g,patchTopology:null};
    assert.ok(g.patchTopology.size>0);
    for(const {vertices,face} of g.corridor)for(const bary of points){
      const contact={vertices,face,bary};
      const expected=contactPatch(uncached,contact),actual=contactPatch(g,contact);
      assert.deepEqual(actual,expected,JSON.stringify({k,face,bary}));
      assert.ok(actual.indices.every(i=>bytes[i*6+1]>0));
      ordered.update(JSON.stringify([face,bary,actual.indices,actual.weights.map(x=>Math.round(x*1e9))])+'\n');
      compared++;
    }
  }
  assert.equal(compared,4064);
  // Ordered outputs of the original stable-sort/pop queue on this pinned
  // authored model. A cost-tie change can otherwise move the contact field.
  assert.equal(ordered.digest('hex'),'f3f64997bbb19c46dd29cad4ccb928e5970b247dab4476be3314e4e971a2c9ff');
  console.log({compared});
});

test('recovering paw lookup preserves legacy motion at overlapping inputs and cutoff',async()=>{
  const {recentPawEvents}=await import('../src/view/duel-pose.js');
  const {pawMotion}=await import('../src/view/pose.js');
  const m=new Match();
  const actions=[
    {actor:0,side:0,action:'push',t:0},{actor:1,side:1,action:'push',t:0},
    {actor:0,side:1,action:'push',t:140},{actor:1,side:0,action:'guard',t:300},
    {actor:1,side:0,action:'up',t:700},{actor:0,side:0,action:'regrip',t:1350}
  ];
  const assertMotions=()=>{
    const events=recentPawEvents(m,m.now);
    for(const role of [0,1])for(const side of [0,1]){
      const lane=role===0?side:1-side, paw=m.paws[role][side];
      const legacy=m.events.findLast(e=>e.contact===lane&&['counter','hit','clash','block'].includes(e.type));
      assert.deepEqual(pawMotion(paw,events[lane],m.now,role),pawMotion(paw,legacy,m.now,role));
    }
  };
  for(let t=0;t<=2300;t++) {
    m.advanceTo(t,actions.filter(x=>x.t===t));
    assertMotions();
  }
  m.events=[
    {t:500,actor:0,type:'clash',contact:0},
    {t:500,actor:1,type:'counter',contact:0},
    {t:500,actor:0,type:'block',contact:1},
    {t:500,actor:null,type:'move',contact:null},
  ];
  for(const row of m.paws)for(const p of row)Object.assign(p,{mode:'recover',since:500,due:1150});
  for(const t of [500,919,920,921]){m.now=t;assertMotions();}
});

test('both actual skinned contact corridors obey the travel limit in mirrored animation',async()=>{
  const {projectContact,contactPatch}=await import('../src/view/coat-surface.js');
  const pose=new DuelPose({template,manifest,clips}),scene=new Scene();
  scene.add(pose.group);
  const coat=new DuelCoat(pose.rigs,{layout,bytes},scene),m=new Match();
  pose.beforeCoatPin=()=>coat.beforePin();
  let clamped=0, checks=0;
  const R=.027*LENGTH;
  for(const t of [0,80,180,260,480,600,900]){
    m.advanceTo(t,t?[]:[
      {actor:0,side:0,action:'push',t:0},{actor:0,side:1,action:'regrip',t:0},
      {actor:1,side:0,action:'regrip',t:0},{actor:1,side:1,action:'push',t:0}
    ]);
    pose.apply('battle',t,m,0);coat.apply('battle',t,m);
    for(const actor of coat.actors)for(const graph of coat.graphs){
      const points=new Map();
      const vertex=i=>points.get(i)??points.set(i,actor.vertex(i,new Vector3())).get(i);
      const point=c=>c.vertices.reduce((p,i,k)=>p.addScaledVector(vertex(i),c.bary[k]),new Vector3());
      const anchor=point(graph.seed);
      const normal=vertex(graph.seed.vertices[1]).clone().sub(vertex(graph.seed.vertices[0]))
        .cross(vertex(graph.seed.vertices[2]).clone().sub(vertex(graph.seed.vertices[0]))).normalize();
      const across=new Vector3().crossVectors(normal,new Vector3(0,0,1)).normalize();
      const up=new Vector3().crossVectors(normal,across).normalize();
      for(let j=0;j<12;j++){
        const angle=j*Math.PI/6, dir=across.clone().multiplyScalar(Math.cos(angle)).addScaledVector(up,Math.sin(angle));
        let face=graph.seed.face;
        for(const d of [.94,1.02,1.08,1.22]){
          const target=anchor.clone().addScaledVector(dir,R*d);
          const next=projectContact(graph,vertex,target,face,anchor);
          face=next.face;
          const reached=point(next).distanceTo(anchor);
          assert.ok(reached<=R+1e-8,'sample exceeded travel limit');
          assert.ok(contactPatch(graph,next).indices.every(i=>bytes[i*6+1]>0),'pressure on excluded skin');
          if(Math.abs(reached-R)<1e-8)clamped++;
          checks++;
        }
      }
    }
  }
  assert.equal(checks,1344);
  assert.ok(clamped>=24,'animated fixture did not exercise reach clipping');
  console.log('Reach limit controls',JSON.stringify({checks,clamped}));
});

test('receiver response follows only the loaded paw and stops on pause or rematch',()=>{
  for(const role of [0,1])for(const side of [0,1]){
    const pose=new DuelPose({template,manifest,clips}), control=new DuelPose({template,manifest,clips});
    control.showReceivedLoad=()=>{};
    const group=new Scene();group.add(pose.group,control.group);
    const match=new Match();
    const inputs=[{actor:role,side,action:'push',t:0},{actor:role,side:1-side,action:'regrip',t:0}];
    for(let t=0;t<=450;t+=25){
      match.advanceTo(t,t===0?inputs:[]);
      pose.apply('battle',t,match,0);control.apply('battle',t,match,0);
    }
    const load=Array.from(pose.loadByPaw);
    for(let i=0;i<4;i++)assert.ok(i===role*2+side?load[i]>.3:load[i]===0,JSON.stringify({role,side,load}));
    const rotation=(r)=>r.byName.head.quaternion;
    assert.ok(rotation(pose.rigs[1-role]).angleTo(rotation(control.rigs[1-role]))>.035);
    assert.deepEqual(rotation(pose.rigs[role]).toArray(),rotation(control.rigs[role]).toArray());
    pose.apply('paused',5450,match,0);
    assert.deepEqual(Array.from(pose.loadByPaw),load);
    const receiver=pose.rigs[1-role];
    const heldHead=receiver.byName.head.position.clone();
    for(const limb of ['FL','FR'])
      assert.ok(patchWorld(receiver,limb).distanceTo(patchWorld(control.rigs[1-role],limb))<1e-6);
    pose.apply('finish',0,match,0);
    assert.ok(receiver.byName.head.position.distanceTo(heldHead)<1e-6);
    pose.apply('finish',250,match,0);
    assert.ok(receiver.byName.head.position.distanceTo(pose.headRest[1-role])<1e-6);
    pose.reset();assert.ok(pose.loadByPaw.every(v=>v===0));
  }
});

test('a successful single-side counter curls and clears only the released palm after the impact',()=>{
  for(const defender of [0,1])for(const side of [0,1]){
    const a=new DuelPose({template,manifest,clips}), b=new DuelPose({template,manifest,clips});
    b.showReleaseGesture=()=>{};
    const scene=new Scene();scene.add(a.group,b.group);
    const m=new Match(), attacker=1-defender;
    const commands=[0,1].flatMap(k=>[{t:0,actor:defender,side:k,action:'guard'},
      {t:50,actor:attacker,side:1-k,action:'push'}]);
    commands.push({t:650,actor:defender,side,action:'up'});
    const selected=side===0?'FL':'FR',other=side===0?'FR':'FL';
    let checked=0,prev=-1,furthest=0;
    for(let t=0;t<=1100;t+=10){
      m.advanceTo(t,commands.filter(x=>x.t>prev&&x.t<=t));prev=t;
      a.apply('battle',t,m,0);b.apply('battle',t,m,0);
      for(const role of [0,1])for(const key of ['FL','FR']){
        const limbA=a.rigs[role].limbs[key],limbB=b.rigs[role].limbs[key];
        const distance=padWorld(limbA).distanceTo(padWorld(limbB));
        const retreating=role===defender&&key===selected&&t>740&&t<1050;
        if(retreating)furthest=Math.max(furthest,distance);
        else if(t>740&&t<1050){
          const gap=padWorld(limbA).distanceTo(patchWorld(a.rigs[1-role],key));
          assert.ok(gap<=LENGTH*.008,JSON.stringify({defender,side,role,key,t,gap}));
        }else assert.ok(distance<1e-6,JSON.stringify({defender,side,role,key,t,distance}));
        const aa=a.rigs[role].byName[key+'digit2a'].quaternion.toArray();
        const bb=b.rigs[role].byName[key+'digit2a'].quaternion.toArray();
        if(role===defender&&key===selected&&t>650&&t<930){
          assert.notDeepEqual(aa,bb);checked++;
        }else assert.deepEqual(aa,bb);
      }
      if(t===790){assert.equal(m.paws[defender][side].mode,'recover');assert.equal(m.paws[defender][1-side].mode,'return');}
    }
    assert.equal(checked,27);
    assert.ok(furthest>LENGTH*.025,JSON.stringify({defender,side,furthest}));
  }
});


test('guard release or timeout relaxes one palm while the other tracks its contact',()=>{
  for(const role of [0,1])for(const side of [0,1])for(const explicit of [true,false]){
    const m=new Match(), a=new DuelPose({template,manifest,clips}), b=new DuelPose({template,manifest,clips});
    b.showReleaseGesture=()=>{};
    const scene=new Scene();scene.add(a.group,b.group);
    const leave=explicit?230:900;
    const input=[{actor:role,side,action:'guard',t:0},
      {actor:role,side:1-side,action:'guard',t:200}];
    if(explicit)input.push({actor:role,side,action:'up',t:leave});
    const chosen=side===0?'FL':'FR',other=side===0?'FR':'FL';
    let last=-1;
    for(const t of [0,200,leave,leave+25,leave+155,leave+310]){
      m.advanceTo(t,input.filter(command=>command.t>last&&command.t<=t));last=t;
      a.apply('battle',t,m,0);b.apply('battle',t,m,0);
      const dp=(r,key)=>padWorld(a.rigs[r].limbs[key]).distanceTo(padWorld(b.rigs[r].limbs[key]));
      const active=t>=leave&&t<leave+310;
      assert.equal(unopposedGuardRelease(m,role,side),active);
      // In the timeout trial the other guard also expires at 1100 ms, after
      // the first paw's main release. It must not be tied to the selected paw.
      const gap=(r,key)=>padWorld(a.rigs[r].limbs[key]).distanceTo(patchWorld(a.rigs[1-r],key));
      if(t<1100)assert.ok(gap(role,other)<=LENGTH*.008);
      for(const name of ['FL','FR'])assert.ok(gap(1-role,name)<=LENGTH*.008);
      if(t<=leave)for(const r of [0,1])for(const name of ['FL','FR'])assert.ok(dp(r,name)<1e-6);
      if(t===leave+155)assert.ok(dp(role,chosen)>LENGTH*.02);
      if(t>=leave+310){
        assert.ok(gap(role,chosen)<=LENGTH*.008);
        // The later guard may itself time out; only matches with neither
        // withdrawal active return byte-for-byte to the prior pose here.
        if(explicit)assert.ok(dp(role,chosen)<1e-6);
      }
    }
    assert.equal(m.events.filter(e=>e.type==='counter'||e.type==='hit').length,0);
    assert.equal(m.position,0);
  }
  assert.ok(releaseRetreat(90,90)<1e-12&&releaseRetreat(400,90)<1e-12);
});

test('a fresh hit or clash takes precedence over an expired guard history',()=>{
  for(const role of [0,1])for(const side of [0,1]){
    const hit=new Match();
    hit.advanceTo(550,[{actor:role,side,action:'guard',t:0},
      {actor:role,side,action:'up',t:80},
      {actor:1-role,side:1-side,action:'push',t:50}]);
    assert.equal(hit.paws[role][side].since,550);
    assert.equal(hit.events.at(-1).type,'hit');
    assert.equal(unopposedGuardRelease(hit,role,side),false);
    const clash=new Match();
    clash.advanceTo(1300,[{actor:role,side,action:'guard',t:0},
      {actor:role,side,action:'up',t:100},
      {actor:1-role,side:1-side,action:'push',t:800},
      {actor:role,side,action:'push',t:800}]);
    assert.equal(clash.events.at(-1).type,'clash');
    assert.equal(unopposedGuardRelease(clash,role,side),false);
  }
});
test('held guard return and a counter create distinct receiver reactions without assigning a second lane',async ()=>{
  const {pawReactionLoad}=await import('../src/view/duel-pose.js');
  for(const role of [0,1])for(const side of [0,1]){
    const m=new Match(),a=1-role;
    const commands=[{t:0,actor:role,side,action:'guard'},{t:50,actor:a,side:1-side,action:'push'}];
    m.advanceTo(540,commands);
    assert.equal(pawReactionLoad(m,role,side),0); // a passive guard is not a shove
    assert.ok(pawReactionLoad(m,a,1-side)>.9);
    m.advanceTo(550);
    assert.equal(pawReactionLoad(m,role,side),.22); // one loaded return lane
    assert.equal(pawReactionLoad(m,a,1-side),0);
    m.advanceTo(650,[{t:650,actor:role,side,action:'up'}]);
    assert.equal(pawReactionLoad(m,role,side),.62); // the actual counter's pulse only
    assert.equal(pawReactionLoad(m,a,1-side),0);
    assert.equal(pawReactionLoad(m,role,1-side),0);
    assert.equal(pawReactionLoad(m,a,side),0);
    m.advanceTo(740);
    assert.equal(pawReactionLoad(m,role,side),0);
  }
});

test('real strand strips do not cut through protected surfaces during a crossed regrip',()=>{
  // Check full posed triangles against the skin, gloss and oral shells.
  // The old face 6047 enters the left front claw at 217 ms in both rounds.
  const protectedType=new Uint8Array(layout.count);
  for(const [i,k] of layout.protected)protectedType[i]=k;
  const v=(i,j,p)=>p[i*3+j];
  const aabb=(p,ix)=>Array.from({length:6},(_,j)=>Math[j<3?'min':'max'](...ix.map(i=>v(i,j%3,p))));
  const P=new Vector3(), A=new Vector3(),B=new Vector3(), C=new Vector3(), D=new Vector3(), Q=new Vector3(), F=new Vector3(), E=new Vector3();
  function interiorSegment(p,i,j,g,k,l,m){
    A.fromArray(g,k*3);B.fromArray(g,l*3).sub(A);C.fromArray(g,m*3).sub(A);
    D.fromArray(p,j*3).sub(P.fromArray(p,i*3));
    E.crossVectors(D,C);const det=B.dot(E);
    if(Math.abs(det)<1e-8)return false;
    P.sub(A);const u=P.dot(E)/det;
    if(u<1e-5||u>1-1e-5)return false;
    Q.crossVectors(P,B);const vv=D.dot(Q)/det;
    if(vv<1e-5||u+vv>1-1e-5)return false;
    const dist=C.dot(Q)/det;
    return dist>1e-5&&dist<1-1e-5;
  }
  const overlap=(a,b,p,q)=>
   a.some((i,k)=>interiorSegment(p,i,a[(k+1)%3],q,...b))||
   b.some((i,k)=>interiorSegment(q,i,b[(k+1)%3],p,...a));
  const boxCells=(b,cb)=>{
    const k=b.map(v=>Math.floor(v/5));
    for(let x=k[0];x<=k[3];x++)for(let y=k[1];y<=k[4];y++)for(let z=k[2];z<=k[5];z++)cb(x+':'+y+':'+z);
  };
  function mark(kind,body,mesh){
    const {position}=mesh.geometry.attributes,ix=mesh.geometry.index.array;
    const keep=[], seen=new Map();
    for(let j=0;j<ix.length;j+=3){
      const ids=[ix[j],ix[j+1],ix[j+2]];
      // Explicit disconnected surfaces of the pinned details mesh: nose
      // skin and nostrils, plus the dark mouth seam on the jaw. Do not
      // confuse the outside of the cheek or the whiskers with the cavity.
      const type=i=>i>=2293&&i<2884?7:i>=3510&&i<3619?8:0;
      const q=kind==='skin'?ids.map(i=>protectedType[i]):kind==='details'?ids.map(type):[6,6,6];
      if(!q[0]||!q.every(x=>x===q[0]))continue;
      keep.push({ids,type:q[0]});
      for(const i of ids)seen.set(i,1);
    }
    return {mesh,keep,seen};
  }
  function posedPart(body,s){
   const points=new Float64Array(3*s.mesh.geometry.attributes.position.count);
   const sample=body.sampler(s.mesh);
   const {position}=s.mesh.geometry.attributes;
   for(const i of s.seen.keys()){
     if(s.mesh===body.mesh)body.vertex(i,F,body.state.getX(i));
     else {F.fromBufferAttribute(position,i);sample.point(i,F,F.x,F.y,F.z);}
     F.toArray(points,i*3);
   }
   const grid=new Map();
   for(const t of s.keep){
     boxCells(aabb(points,t.ids),cell=>(grid.get(cell)??grid.set(cell,[]).get(cell)).push(t));
   }
   return {grid,points};
  }
  function audit(body,parts){
   const out=new Map(), p=body.cardP.array, n=body.card.geometry.drawRange.count/6;
   const step=new Set();
   for(let j=0;j<n;j++){
     const a=j*4, corners=[a,a+1,a+2,a+3], box=aabb(p,corners), faces=[[a,a+1,a+2],[a+2,a+1,a+3]];
     for(const {grid,points} of parts){
      step.clear();
      boxCells(box,cell=>{for(const q of grid.get(cell)??[])step.add(q);});
      for(const thing of step){
        const q=aabb(points,thing.ids);
        if(q.slice(0,3).some((v,k)=>v>box[k+3]||q[k+3]<box[k]))continue;
        if(!faces.some(f=>overlap(f,thing.ids,p,points)))continue;
        const face=layout.cards[j],key=face+':'+thing.type;
        out.set(key,{face,type:thing.type});
      }
     }
   }
   return [...out.values()];
  }
  const cases=[];
  const hz=60;
  const roles=[0,1];
  for(const round of roles)for(const mirror of roles){
   const p=new DuelPose({template,manifest,clips}),scene=new Scene();scene.add(p.group);
   const c=new DuelCoat(p.rigs,{layout,bytes},scene);c.quality.sample=()=>{};p.beforeCoatPin=()=>c.beforePin();
   const groups=c.actors.map(body=>{
    const details=[mark('skin',body,body.mesh)];
    body.rig.actor.traverse(o=>{
      if(o.isSkinnedMesh&&['gloss','details'].includes(o.material?.name))details.push(mark(o.material.name,body,o));
    });
    assert.equal(details.length,3);
    assert.ok(details.every(region=>region.keep.length>100));

    return details;
   });
   let frames=0;const samples=[];
   function draw(mode,t,m){
    p.apply(mode,t,m,round);c.apply(mode,t,m);
    c.actors.forEach((body,i)=>{
     body.syncSkin();const marks=groups[i].map(o=>posedPart(body,o));
     const rows=audit(body,marks);
     if(rows.length>0)samples.push({mode,t,role:i,rows});
    });
    frames++;
   }
   let m=new Match(), now=-1;
   const schedule =
   [{t:0,actor:mirror,side:1,action:'guard'},{t:70,actor:1-mirror,side:0,action:'push'},
   {t:80,actor:mirror,side:0,action:'regrip'},{t:160,actor:1-mirror,side:1,action:'push'},
   {t:660,actor:mirror,side:1,action:'up'}];
   const step=(max,fn)=>{for(let i=0;i<=max;i++)fn(Math.round(i/hz*1000));};
   draw('intro',0,m);
   step(25,t=>{m.advanceTo(t,schedule.filter(e=>e.t>now&&e.t<=t));now=t;draw('battle',t,m)});
   m.advanceTo(30000);if(!m.result){m.overtime();m.advanceTo(8000);}
   draw('finish',2135,m);
   cases.push({round,mirror,frames,samples});
  }

  const collisions=cases.flatMap(c=>c.samples.map(sample=>({round:c.round,mirror:c.mirror,...sample})));
  assert.equal(cases.reduce((n,c)=>n+c.frames,0),112,'missing protection replay cases');
  assert.deepEqual(collisions,[],'rendered strand triangles crossed protected skin or a gloss shell');
});


test('double-clash blend begins at the second lane, keeps the first clip clock and ends without a cut',()=>{
  const m=new Match();
  const simultaneous=[0,1].flatMap(actor=>[0,1].map(side=>({t:0,actor,side,action:'push'})));
  m.advanceTo(500,simultaneous);
  assert.equal(doubleClashPresentation(m,499),null);
  assert.deepEqual(doubleClashPresentation(m,500),{frame:149,influence:0});
  assert.equal(doubleClashPresentation(m,660).influence,1);
  assert.ok(doubleClashPresentation(m,1029).influence<.001);
  assert.equal(doubleClashPresentation(m,1030),null);
  const staggered={events:[{type:'clash',contact:0,t:500},{type:'clash',contact:1,t:619}]};
  assert.equal(doubleClashPresentation(staggered,618),null);
  assert.deepEqual(doubleClashPresentation(staggered,619),{frame:149+119*.17,influence:0});
  assert.ok(doubleClashPresentation(staggered,699).influence>.49);
  assert.equal(doubleClashPresentation(staggered,1030),null);
  assert.equal(doubleClashPresentation({events:[...staggered.events.slice(0,1),{type:'clash',contact:1,t:621}]},700),null);
});

test('settling out of a double clash preserves world-pose continuity and rear-foot support',async()=>{
  const rows=[];
  for(const round of [0,1])for(const hz of [30,60,120])for(const offset of [0,117]){
    const p=new DuelPose({template,manifest,clips}),scene=new Scene();scene.add(p.group);
    const coat=new DuelCoat(p.rigs,{layout,bytes},scene),m=new Match();
    p.beforeCoatPin=()=>coat.beforePin();coat.quality.sample=()=>{};coat.quality.level=0;
    const inputs=[0,1150+offset].flatMap(at=>[0,1].flatMap(actor=>[0,1].map(side=>{
      const lane=actor===0?side:1-side;
      return {actor,side,action:'push',t:at+offset*lane};
    })));
    const probes=[];
    for(const t of [0,499,500,500+offset,1029,1030,2179+offset,2180+offset])probes.push(t);
    const times=[...new Set([...Array(Math.ceil(hz*2.45)+1).keys()].map(f=>Math.round(f*1000/hz)).concat(probes))].sort((a,b)=>a-b);
    let prev=null,maxCut=0,maxHeld=0,maxDrift=0;const support=new Map();
    for(const t of times){
      m.advanceTo(t,inputs.filter(e=>e.t>(prev?.t??-1)&&e.t<=t));p.apply('battle',t,m,round);coat.apply('battle',t,m);
      const current=p.rigs.flatMap(r=>['FL','FR','HL','HR'].map(k=>padWorld(r.limbs[k])));
      for(const [role,a] of coat.actors.entries()){
        const min=Math.min(a.soleZ('HL'),a.soleZ('HR'));
        assertPlantedSupport(min,{round,hz,t,role});
        assertGroundClearance(a.tailMinimumZ(),{round,hz,t,role,type:'tail'});
        for(const [side,name] of ['HL','HR'].entries()){
          const tag=role*2+side,z=a.soleZ(name);
          assertGroundClearance(z,{round,hz,t,role,side,type:'hind sole'});
          if(z>SUPPORT_BAND||p.footstep(side,t).z>1e-4){support.delete(tag);continue;}
          const v=padWorld(a.rig.limbs[name]),old=support.get(tag);
          if(old){
            const drift=Math.hypot(v.x-old.x,v.y-old.y);maxDrift=Math.max(maxDrift,drift);
            assertPlantedDrift(drift,{round,hz,t,role,side,type:'plant'});
          }else support.set(tag,v);
        }
      }
      for(const [key,c] of coat.active){
        const role=key>>1,a=coat.actors[role],b=coat.actors[1-role];
        if(!coat.contacting.has(key))continue;
        const gap=padWorld(a.rig.limbs[c.name]).distanceTo(b.surface(c,true).p);
        maxHeld=Math.max(maxHeld,gap);assert.ok(gap<=LENGTH*.008,JSON.stringify({round,hz,offset,t,key,gap}));
      }
      if([1030,2180+offset].includes(t)){
        assert.equal(prev.t,t-1);
        const jump=Math.max(...current.map((v,i)=>v.distanceTo(prev.current[i])));
        maxCut=Math.max(maxCut,jump);
        assert.ok(jump<1,JSON.stringify({round,hz,offset,t,jump}));
      }
      prev={t,current};
    }
    assert.equal(m.position,0);assert.equal(m.events.filter(e=>e.type==='clash').length,4);
    rows.push({round,hz,offset,maxCut,maxHeld,maxDrift});
  }
  console.log('Double-clash transitions (model units): '+JSON.stringify(rows));
  if(process.env.COAT_EVIDENCE){await mkdir(process.env.COAT_EVIDENCE,{recursive:true});
    await writeFile(join(process.env.COAT_EVIDENCE,'double-clash-transitions.json'),JSON.stringify({revision:process.env.COAT_REVISION,rows},null,2));}
});


test('the direct sampler exactly matches two separately sampled authored poses',()=>{
  const first=new DuelPose({template,manifest,clips});
  const second=new DuelPose({template,manifest,clips});
  const capture=r=>[
    ...r.actor.position.toArray(),...r.actor.quaternion.toArray(),
    ...r.bones[0].position.toArray(),...r.bones.flatMap(x=>x.quaternion.toArray()),
  ];
  const clipNames=['standard','low'];
  let values=0;
  for(const [role,x] of first.rigs.entries())for(const name of clipNames){
    const y=second.rigs[role],normal=clips[name],impact=clips.doublearch;
    for(const normalFrame of [-.53,65.63,105.137,normal.length/500+8])
    for(const impactFrame of [0,149.012,191.44,impact.length/500+3])
    for(const toNormal of [0,.0001,.2,.513,.9997,1]){
      // Reference keeps exactly the old order: sample the normal pose, sample
      // recoil, then interpolate back from recoil toward the normal pose.
      sample(x,normal,role,normalFrame);
      const n=capture(x),t=x.actor.position.clone(),q=x.actor.quaternion.clone();
      const pelvis=x.bones[0].position.clone(),rot=x.bones.map(b=>b.quaternion.clone());
      sample(x,impact,role,impactFrame);
      x.actor.position.lerp(t,toNormal);
      x.actor.quaternion.slerp(q,toNormal);
      x.bones[0].position.lerp(pelvis,toNormal);
      x.bones.forEach((bone,i)=>bone.quaternion.slerp(rot[i],toNormal));
      blendBattleSamples(y,normal,impact,role,normalFrame,impactFrame,toNormal);
      assert.equal(n.length,capture(y).length);
      const expected=capture(x);assert.deepEqual(capture(y),expected);
      values+=expected.length;
    }
  }
  assert.equal(values,96000);
});

test('rim hairs are skinned at both ends, respect the dry mask and share no live pressure', async()=>{
  const {addFringes} = await import('../src/view/coat-fringe.js');
  const {applyEarLayer,decodeEarLayer} = await import('../src/view/coat-ear.js');
  const {dressFace} = await import('../src/view/coat-face.js');
  const earBytes=await readFile(base+'coat-ear-v1.bin');
  const ear=decodeEarLayer(earBytes.buffer.slice(earBytes.byteOffset,earBytes.byteOffset+earBytes.length),layout.sha);
  const pose=new DuelPose({template,manifest,clips}), scene=new Scene();
  scene.add(pose.group);
  const {actors}=new DuelCoat(pose.rigs,{layout,bytes},scene);
  for (const a of actors) {
    // Node fixture omits the JPEG. Only a texture handle is needed to bind the ear.
    a.mesh.material.map=new Texture();
    dressFace(a.rig);
  }
  // Exercise both paths: one ear download succeeded and one was unavailable.
  assert.ok(applyEarLayer(actors[0].rig,ear));
  assert.equal(applyEarLayer(actors[1].rig,null),false);
  addFringes(actors);
  const [a,b]=actors, [layer,other]=actors.map(a=>a.mesh.getObjectByName('coat-fringe'));
  const rim=a.rig.actor.getObjectByName('coat-ear').getObjectByName('coat-fringe');
  assert.ok(rim.geometry.index.count>0);
  // Do not let the pose that first populates the bounding sphere decide
  // which transparent hairs are painted over others or the floor shadow.
  assert.ok(0<layer.renderOrder && layer.renderOrder<rim.renderOrder);
  assert.ok(rim.renderOrder<a.card.renderOrder && other.renderOrder<b.card.renderOrder);
  for(const m of [layer,other,rim,a.card,b.card]) {
    assert.ok(m.material.transparent && m.material.depthTest && !m.material.depthWrite);
  }
  assert.equal(b.rig.actor.getObjectByName('coat-ear'),undefined);
  assert.equal(layer.skeleton,a.mesh.skeleton);
  assert.equal(other.skeleton,b.mesh.skeleton);
  assert.notEqual(other.skeleton,layer.skeleton);
  const {index,attributes}=layer.geometry, count=a.state.count;
  assert.equal(attributes.position,other.geometry.attributes.position);
  assert.notEqual(attributes.coatState,other.geometry.attributes.coatState);
  const roots=new Set(), regions=new Set();
  for (const id of index.array) {
    const root=id%count;
    assert.ok(id<2*count && bytes[6*root+1]>0);
    assert.ok(Number.isFinite(attributes.growth.getZ(id)) && attributes.growth.getZ(id)>0);
    roots.add(root);
    regions.add(bytes[6*root]);
  }
  assert.equal(regions.size,6);
  for (const [id] of layout.protected) assert.ok(!roots.has(id));
  for (const name of ['position','normal','uv','skinIndex','skinWeight']) {
    const source=a.mesh.geometry.attributes[name].array, data=attributes[name].array;
    assert.deepEqual(data.subarray(0,source.length),source);
    assert.deepEqual(data.subarray(source.length),source);
  }
  const root=[...roots][0], live=attributes.coatState;
  a.drawCards(768);
  a.state.clearUpdateRanges();
  a.state.setXYZW(root,.16,.45,-.12,.08);
  a.state.addUpdateRange(root*4,4);
  a.state.needsUpdate=true;
  a.drawCards(768);
  for(const id of [root,root+count]) {
    assert.equal(live.getX(id),a.state.getX(root));
    assert.equal(live.getZ(id),a.state.getZ(root));
    assert.equal(other.geometry.attributes.coatState.getX(id),0);
  }
  a.drawCards(256);
  assert.ok(!layer.visible && !rim.visible && a.card.visible);
  const hiddenVersion=live.version;
  for (let i=0; i<8; i++) {
    a.state.needsUpdate=true;
    a.drawCards(0);
  }
  assert.equal(live.version,hiddenVersion);
  assert.ok(!layer.visible && !rim.visible && !a.card.visible);
  a.reset();
  a.drawCards(768);
  assert.ok(layer.visible && rim.visible && live.array.every(x=>x===0));
  console.log({bodyEdges:index.count/6,earEdges:rim.geometry.index.count/6,roots:roots.size});
});
