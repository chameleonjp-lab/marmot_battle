import { Group, Quaternion, Vector3 } from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';

const vec = () => new Vector3(),
  quat = () => new Quaternion();
const nextQ = quat(),
  nextV = vec();
export function makeActor(template, rig) {
  const native = clone(template),
    actor = new Group();
  const bones = rig.bones.map((name) => native.getObjectByName('A_' + name));
  if (bones.some((b) => !b?.isBone)) throw Error('Unexpected marmot skeleton');
  native.position.set(-bones[0].position.x, -bones[0].position.y, 0);
  actor.add(native);
  native.traverse((o) => {
    if (o.isSkinnedMesh) o.frustumCulled = false;
  });
  const byName = Object.fromEntries(rig.bones.map((n, i) => [n, bones[i]]));
  const limbs = {};
  for (const [name, offset] of Object.entries(rig.pads)) {
    const front = name[0] === 'F',
      side = name[1];
    const [upper, lower, tip] = (
      front ? ['upper', 'forearm', 'palm'] : ['thigh', 'shin', 'foot']
    ).map((n) => byName[n + side]);
    limbs[name] = { upper, lower, tip, pad: vec().fromArray(offset) };
  }
  return { actor, bones, byName, limbs, patches: rig.patches };
}

// Samples are in producer order: root translation + rotation, pelvis translation, 60 rotations.
export function sample(rig, data, role, sampleIndex, actors = 2) {
  const stride = actors * 250;
  const index = Math.min(data.length / stride - 1, Math.max(0, sampleIndex)),
    i = Math.floor(index),
    f = index - i;
  let a = i * stride + role * 250,
    b = Math.min(i + 1, data.length / stride - 1) * stride + role * 250;
  function pos(v) {
    v.fromArray(data, a).lerp(nextV.fromArray(data, b), f);
    a += 3;
    b += 3;
  }
  function rot(q) {
    q.fromArray(data, a).slerp(nextQ.fromArray(data, b), f);
    a += 4;
    b += 4;
  }
  pos(rig.actor.position);
  rot(rig.actor.quaternion);
  pos(rig.bones[0].position);
  for (const bone of rig.bones) rot(bone.quaternion);
}
// Blend the two sampled streams directly into each joint instead
// of copying and then overwriting a complete intermediate rig.
const blendQ = quat(), blendV = vec();
export function blendBattleSamples(rig,aData,bData,role,aSample,bSample,toA){
  const stride=500;
  aSample=Math.min(aData.length/stride-1,Math.max(0,aSample));
  bSample=Math.min(bData.length/stride-1,Math.max(0,bSample));
  const ai=Math.floor(aSample),bi=Math.floor(bSample),af=aSample-ai,bf=bSample-bi;
  let a=ai*stride+role*250, an=Math.min(ai+1,aData.length/stride-1)*stride+role*250;
  let b=bi*stride+role*250, bn=Math.min(bi+1,bData.length/stride-1)*stride+role*250;
  function pos(v){
    blendV.fromArray(aData,a).lerp(nextV.fromArray(aData,an),af);
    v.fromArray(bData,b).lerp(nextV.fromArray(bData,bn),bf).lerp(blendV,toA);
    a+=3;an+=3;b+=3;bn+=3;
  }
  function rot(q){
    blendQ.fromArray(aData,a).slerp(nextQ.fromArray(aData,an),af);
    q.fromArray(bData,b).slerp(nextQ.fromArray(bData,bn),bf).slerp(blendQ,toA);
    a+=4;an+=4;b+=4;bn+=4;
  }
  pos(rig.actor.position);rot(rig.actor.quaternion);pos(rig.bones[0].position);
  for(const bone of rig.bones)rot(bone.quaternion);
}
export function padWorld(limb, out = vec()) {
  return limb.tip.localToWorld(out.copy(limb.pad));
}
const vertex = vec();
export function patchWorld(other, limb, target = vec()) {
  target.set(0, 0, 0);
  for (const [index, x, y, z, weight] of other.patches[limb]) {
    const bone = other.bones[index];
    target.addScaledVector(bone.localToWorld(vertex.set(x, y, z)), weight);
  }
  return target;
}
const root = vec(),
  elbow = vec(),
  wrist = vec(),
  target = vec(),
  axis = vec(),
  pole = vec(),
  joint = vec();
const src = vec(),
  dst = vec(),
  delta = quat(),
  parentQ = quat(),
  worldQ = quat(),
  soleQ = quat();
function aim(bone, child, to) {
  bone.getWorldPosition(src);
  dst.copy(to).sub(src).normalize();
  child.getWorldPosition(axis).sub(src).normalize();
  delta.setFromUnitVectors(axis, dst);
  bone.getWorldQuaternion(worldQ).premultiply(delta);
  bone.parent.getWorldQuaternion(parentQ);
  bone.quaternion.copy(parentQ.invert().multiply(worldQ));
}
// Preserve the bent elbow/knee plane and sole orientation while moving the contact point.
export function pin(limb, goal, bend = 0) {
  const { upper, lower, tip, pad } = limb;
  upper.getWorldPosition(root);
  lower.getWorldPosition(elbow);
  tip.getWorldPosition(wrist);
  tip.getWorldQuaternion(soleQ);
  target.copy(pad).applyQuaternion(soleQ).negate().add(goal);
  axis.copy(target).sub(root);
  const a = root.distanceTo(elbow),
    b = elbow.distanceTo(wrist);
  const d = Math.max(Math.abs(a - b) + 0.001, Math.min(a + b - 0.001, axis.length()));
  axis.normalize();
  pole.copy(elbow).sub(root);
  pole.addScaledVector(axis, -pole.dot(axis)).normalize();
  // Optional presentation roll about the shoulder-to-contact axis.
  if (bend) pole.applyAxisAngle(axis, bend);
  const x = (a * a - b * b + d * d) / (2 * d);
  joint
    .copy(root)
    .addScaledVector(axis, x)
    .addScaledVector(pole, Math.sqrt(Math.max(0, a * a - x * x)));
  aim(upper, lower, joint);
  aim(lower, tip, target);
  lower.getWorldQuaternion(parentQ);
  tip.quaternion.copy(parentQ.invert().multiply(soleQ));
}

const banks = {
  push: ['drive', 132, 180],
  guard: ['hindbrace', 180, 198],
  return: ['brace', 179, 225],
  caught: ['brace', 178, 228],
  regrip: ['regrip', 215, 294],
  counter: ['brace', 210, 266],
  clash: ['doublearch', 144, 195],
};
const progress = (t, d) => Math.max(0, Math.min(1, t / d));
export function pawMotion(paw, event, t, role) {
  const age = event ? t - event.t : Infinity;
  if (
    paw.mode === 'recover' &&
    age < 420 &&
    ['counter', 'clash', 'hit', 'block'].includes(event?.type)
  ) {
    const key =
      event.type === 'clash'
        ? 'clash'
        : event.actor !== role
          ? 'guard'
          : event.type === 'hit'
            ? 'push'
            : event.type === 'block'
              ? 'guard'
              : event.type;
    return { key, age, duration: 420, weight: 1 - age / 420 };
  }
  return banks[paw.mode]
    ? { key: paw.mode, age: t - paw.since, duration: paw.due - paw.since, weight: 1 }
    : null;
}
export function mixArm(rig, assets, role, side, motion) {
  if (!motion) return;
  const { key, age, duration, weight } = motion,
    [id, start, end] = banks[key];
  const f = progress(age, duration),
    index = Math.round(start + (end - start) * f);
  const sign = side === 'L' ? 1 : -1;
  const onset = Math.min(1, 0.32 + age / 80) * weight;
  for (const [i, name] of assets.manifest.bones.entries()) {
    if (
      !(
        (/^(scapula|upper|forearm|palm)/.test(name) && name.endsWith(side)) ||
        name.startsWith('F' + side + 'digit')
      )
    )
      continue;
    const offset = index * 500 + role * 250 + 10 + i * 4;
    nextQ.fromArray(assets.clips[id], offset);
    rig.bones[i].quaternion.slerp(nextQ, 0.46 * onset);
  }
  // The first rendered frame already has a readable shoulder cue on the controlling side.
  const shoulder = rig.byName['scapula' + side];
  const amplitude = key === 'push' || key === 'counter' ? 0.24 : key === 'regrip' ? 0.29 : -0.19;
  shoulder.rotateY(amplitude * onset * (0.7 + 0.3 * Math.sin(Math.PI * f)));
  shoulder.rotateX(sign * 0.1 * onset);
}
export function heldFrame(clip) {
  return clip.contacts.find((row) => row.slice(1).every((bits) => (bits & 60) === 60))?.[0] ?? 84;
}
