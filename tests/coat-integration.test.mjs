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
