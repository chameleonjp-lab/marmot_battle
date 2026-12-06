import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { Bone, Group } from 'three';
import { makeActor, sample, padWorld, pin, mixArm, patchWorld } from '../src/view/pose.js';

const path = 'public/assets/marmot/';
const manifest = JSON.parse(await readFile(path + 'rig.json'));
const buf = await readFile(path + 'marmot-lite.glb');
const gltf = JSON.parse(buf.toString('utf8', 20, 20 + buf.readUInt32LE(12)));
// Rebuild the actual glTF joint hierarchy for numerical tests without a graphics device.
const joints = new Set(gltf.skins[0].joints);
const nodes = gltf.nodes.map((n, i) => {
  const o = joints.has(i) ? new Bone() : new Group();
  o.name = n.name;
  if (n.translation) o.position.fromArray(n.translation);
  if (n.rotation) o.quaternion.fromArray(n.rotation);
  return o;
});
gltf.nodes.forEach((n, i) => {
  for (const child of n.children ?? []) nodes[i].add(nodes[child]);
});
const template = nodes[gltf.scenes[0].nodes[0]],
  clips = {};
for (const [id, clip] of Object.entries(manifest.clips)) {
  const bytes = gunzipSync(await readFile(path + id + '.bin.gz'));
  assert.equal(bytes.byteLength, clip.frames * 2000);
  clips[id] = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
}
const assets = { manifest, clips };
const length = 320.427046;
test('the production skeleton has two independent sets of 60 joints', () => {
  const a = makeActor(template, manifest),
    b = makeActor(template, manifest);
  assert.equal(a.bones.length, 60);
  const oldA = a.byName.scapulaR.quaternion.clone(),
    oldB = b.bones.map((bone) => bone.quaternion.clone());
  a.byName.scapulaL.rotateX(0.4);
  assert.ok(a.byName.scapulaR.quaternion.equals(oldA));
  b.bones.forEach((bone, i) => assert.ok(bone.quaternion.equals(oldB[i])));
});
test('every recorded support and contact in the 12 source clips meets its spatial tolerance', () => {
  const rigs = [0, 1].map(() => makeActor(template, manifest));
  let maxGap = 0,
    maxSlip = 0;
  for (const [id, clip] of Object.entries(manifest.clips)) {
    let row = 0;
    const anchors = new Map();
    for (let frame = 0; frame < clip.frames; frame++) {
      if (clip.contacts[row + 1]?.[0] === frame) row++;
      rigs.forEach((rig, role) => sample(rig, clips[id], role, frame));
      for (const [role, rig] of rigs.entries()) {
        const bits = clip.contacts[row][1 + role];
        for (const [i, leg] of ['FL', 'FR', 'HL', 'HR'].entries()) {
          const pos = padWorld(rig.limbs[leg]),
            key = role + leg;
          if (bits & (1 << i)) {
            const anchor = anchors.get(key) ?? pos;
            anchors.set(key, anchor);
            const slip = Math.hypot(pos.x - anchor.x, pos.y - anchor.y) / length;
            maxSlip = Math.max(maxSlip, slip);
            assert.ok(slip <= 0.005, [id, frame, leg, 'slip', slip].join(' '));
          } else anchors.delete(key);
          if (i < 2 && bits & (1 << (i + 4))) {
            const gap = pos.distanceTo(patchWorld(rigs[1 - role], leg)) / length;
            maxGap = Math.max(maxGap, gap);
            assert.ok(gap <= 0.008, [id, frame, leg, 'gap', gap].join(' '));
          }
        }
      }
    }
  }
  console.log('12 clips: max held gap / planted slip (% L):', maxGap * 100, maxSlip * 100);
});
test('isolated push, brace, return, clash and regrip preserve the held palm and opposite shoulder', () => {
  const rig = makeActor(template, manifest);
  for (const role of [0, 1])
    for (const side of ['L', 'R'])
      for (const key of ['push', 'guard', 'counter', 'clash', 'return', 'regrip']) {
        sample(rig, clips.standard, role, 100);
        const limb = rig.limbs['F' + side],
          target = padWorld(limb);
        const other = rig.byName['scapula' + (side === 'L' ? 'R' : 'L')];
        const q = other.quaternion.clone();
        mixArm(rig, assets, role, side, { key, age: 230, duration: 500, weight: 1 });
        pin(limb, target);
        assert.ok(
          padWorld(limb).distanceTo(target) / length <= 0.008,
          key + ' ' + role + ' ' + side,
        );
        assert.ok(1 - Math.abs(other.quaternion.dot(q)) < 1e-6);
      }
});

import { DuelPose } from '../src/view/duel-pose.js';
import { Match } from '../src/battle/match.js';
test('gameplay contact patches and planted feet remain aligned for mixed and simultaneous actions', () => {
  let largestGap = 0,
    largestSlip = 0, releasedSamples = 0;
  for (const role of [0, 1])
    for (const side of [0, 1])
      for (const kind of ['mixed', 'double', 'clash', 'singleClash']) {
        const m = new Match(),
          duel = new DuelPose({ ...assets, template });
        const action = (actor, paw, action, t) => ({ actor, side: paw, action, t });
        const inputs =
          kind === 'mixed'
            ? [
                action(role, side, 'guard', 15),
                action(1 - role, 1 - side, 'push', 30),
                action(role, 1 - side, 'push', 230),
                action(role, side, 'up', 620),
              ]
            : [action(role, side, 'push', 20), action(role, 1 - side, 'push', 20)];
        if (kind.includes('lash')) inputs.push(action(1 - role, 1 - side, 'push', 100));
        if (kind === 'clash') inputs.push(action(1 - role, side, 'push', 100));
        const first = new Map();
        let prev = -1;
        for (let t = 0; t <= 1500; t += 10) {
          m.advanceTo(
            t,
            inputs.filter((e) => e.t > prev && e.t <= t),
          );
          prev = t;
          duel.apply('battle', t, m, role);
          const step = (t - duel.stepStart) / 400;
          for (const [actor, rig] of duel.rigs.entries()) {
            for (const [pawIndex,leg] of ['FL', 'FR'].entries()) {
              const lane = actor === 0 ? pawIndex : 1-pawIndex;
              const paw = m.paws[actor][pawIndex];
              const counter = m.events.find(e=>e.type==='counter'&&e.actor===actor&&e.contact===lane&&e.t===paw.since);
              // The role that actually released in this fixture can withdraw
              // only after the impact. All other old contact checks remain.
              if (kind==='mixed'&&actor===role&&pawIndex===side&&counter&&
                paw.mode==='recover'&&t-counter.t>90&&t-counter.t<400){
                releasedSamples++;continue;
              }
              const gap =
                padWorld(rig.limbs[leg]).distanceTo(patchWorld(duel.rigs[1 - actor], leg)) / length;
              largestGap = Math.max(largestGap, gap);
              assert.ok(gap <= 0.008, [kind, t, actor, leg, 'gap', gap].join(' '));
            }
            for (const [i, leg] of ['HL', 'HR'].entries()) {
              const swing = step > i / 2 && step < (i + 1) / 2;
              const name = actor + leg,
                now = padWorld(rig.limbs[leg]);
              if (swing) {
                first.delete(name);
                continue;
              }
              const anchor = first.get(name) ?? now;
              first.set(name, anchor);
              const slip = Math.hypot(anchor.x - now.x, anchor.y - now.y) / length;
              largestSlip = Math.max(largestSlip, slip);
              assert.ok(slip <= 0.005, [kind, t, actor, leg, 'slip', slip].join(' '));
            }
          }
        }
      }
  console.log('Mixed gameplay max gap / planted slip (% L):', largestGap * 100, largestSlip * 100);
  assert.equal(releasedSamples,4*30);
});

test('a second scored push during a step leaves the supporting hind foot on its mark', () => {
  const m = new Match(),
    duel = new DuelPose({ ...assets, template });
  const inputs = [
    { actor: 0, side: 0, action: 'push', t: 0 },
    { actor: 0, side: 1, action: 'push', t: 160 },
  ];
  let anchored;
  for (let t = 0; t <= 920; t += 10) {
    m.advanceTo(
      t,
      inputs.filter((e) => e.t === t),
    );
    duel.apply('battle', t, m, 0);
    if (t === 610) anchored = padWorld(duel.rigs[0].limbs.HR);
    if (t >= 620) {
      const pad = padWorld(duel.rigs[0].limbs.HR);
      assert.ok(
        Math.hypot(pad.x - anchored.x, pad.y - anchored.y) / length <= 0.005,
        'sliding support at ' + t,
      );
    }
  }
});

test('a regrip adds a continuous lift and roll, then returns to the original endpoint',async()=>{
  const {regripGesture}=await import('../src/view/duel-pose.js');
  const duration=850;
  for(const t of [-40,0,850,900]){
    const {height,roll,withdraw}=regripGesture(t,duration);
    assert.ok(Math.abs(height)<1e-9&&Math.abs(roll)<1e-9&&Math.abs(withdraw)<1e-9);
  }
  assert.deepEqual(regripGesture(duration/2,duration),{height:43,roll:-.24,withdraw:8});
  for(const t of [1,2,5,17,75,180,400]){
    const a=regripGesture(t,duration),b=regripGesture(duration-t,duration);
    assert.ok(Math.abs(a.height-b.height)<1e-10&&Math.abs(a.roll-b.roll)<1e-10&&Math.abs(a.withdraw-b.withdraw)<1e-10);
    assert.ok(a.height>0&&a.height<=43&&a.roll>=-.24&&a.roll<=0&&a.withdraw>0&&a.withdraw<=8);
  }
  const extra=(t)=>regripGesture(t,duration).height-19*Math.sin(Math.PI*t/duration);
  assert.ok(extra(1)<.001&&extra(849)<.001);
});
test('timed footsteps agree after delayed frames and after two move events between renders',()=>{
  const common=[821,905,951,1013,1125,1260],digest=[];
  for(const actor of [0,1])for(const reverse of [false,true]){
    const results=[];
    for(const period of [1000/30,1000/60,1000/120,1000]){
      const m=new Match(), duel=new DuelPose({...assets,template});
      const input=[{t:7,actor,side:0,action:'push'},{t:174,actor:reverse?1-actor:actor,side:reverse?0:1,action:'push'}];
      const steps=new Set(common);
      for(let t=0;t<=1260;t+=period){if(period>=1000)break;steps.add(Math.round(t));}
      steps.add(0);
      let from=-1;
      const trace=[];
      for(const t of [...steps].sort((a,b)=>a-b)){
        m.advanceTo(t,input.filter(e=>e.t>from&&e.t<=t));from=t;
        duel.apply('battle',t,m,0);
        if(common.includes(t))trace.push([
          duel.group.position.x,...['HL','HR'].flatMap((leg,i)=>[
            duel.footstep(i,t).x,duel.footstep(i,t).z,
            ...duel.rigs.flatMap(r=>padWorld(r.limbs[leg]).toArray()),
          ]),
        ]);
      }
      assert.deepEqual(m.events.filter(e=>e.type==='move').map(e=>e.t),[627,794]);
      assert.equal(m.position,reverse?0:actor===0?2:-2);
      results.push(trace);
    }
    let worst=0;
    for(const sample of results.slice(1))
      for(const [i,x] of sample.entries())for(const [j,v] of x.entries())
        worst=Math.max(worst,Math.abs(v-results[0][i][j]));
    digest.push({actor,reverse,maxComponentDifference:worst});
  }
  console.log('Intermittent footstep replay:',JSON.stringify(digest));
  for(const row of digest)assert.ok(row.maxComponentDifference<1e-8,JSON.stringify(row));
});
