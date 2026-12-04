import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {Scene} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {DuelPose} from '../src/view/duel-pose.js';
import {DuelCoat,validCoat,CoatQuality} from '../src/view/coat.js';
import {LENGTH,MAX_DEPTH} from '../src/view/coat-field.js';
import {Match} from '../src/battle/match.js';
import {padWorld} from '../src/view/pose.js';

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
        maxGap=Math.max(maxGap,padWorld(a.rig.limbs[contact.name]).distanceTo(coat.actors[1-role].surface(contact,true).p)/LENGTH);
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

test('a hit remains a short pressure pulse after the rules transition the paw to recover',async()=>{
  const {contactPressure}=await import('../src/view/coat.js');
  const m=new Match();
  m.advanceTo(500,[{actor:0,side:1,action:'push',t:0}]);
  assert.equal(m.paws[0][1].mode,'recover');
  assert.equal(contactPressure(m,0,1),1);
  assert.notEqual(contactPressure(m,0,0),1);
  assert.notEqual(contactPressure(m,1,0),1);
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
