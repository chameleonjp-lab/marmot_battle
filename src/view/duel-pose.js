import * as T from 'three';
import {GUARD} from '../battle/contact.js';
import {contactPressure} from './coat.js';
import {
  makeActor,
  sample,
  mixArm,
  pawMotion,
  heldFrame,
  padWorld,
  pin,
  patchWorld,
} from './pose.js';
const clamp = (n) => Math.min(1, Math.max(0, n));
const ease = (n) => {
  n = clamp(n);
  return n * n * (3 - 2 * n);
};
const names = ['FL', 'FR', 'HL', 'HR'];
const muzzle = new T.Vector3();
const foreNames = ['FL', 'FR'];
const COUNTER_IMPACT_MS = 90;
const RELEASE_ARC_MS = 310;
const REJOIN_MS = 1250;
const REJOIN_IN_MS = 360;
const REJOIN_OUT_MS = 290;
const FINISH_IN_MS = 175;
const FINISH_WALK_BLEND_MS = 130;
const INTRO_END_MS = 3000;
const INTRO_BLEND_MS = 280;
const WALK_END_MS = 920;
const WALK_BLEND_MS = 130;
const DOUBLE_CLASH_MS = 530;
const DOUBLE_CLASH_BLEND_MS = 160;
// A higher, gently rolled wrist makes letting go readable without moving the
// held wrist or replacing the authored regrip. The extra excursion eases to
// zero at both ends, so it cannot snap the wrist at contact restoration.
export function regripGesture(age,duration){
  const phase=Math.sin(Math.PI*clamp(age/duration));
  const arc=phase*phase;
  return {height:19*phase+24*arc,roll:-.24*arc,withdraw:8*arc};
}
export function recentPawEvents(match,t){
  // Paw motions consult contact history only while recovering. Each lane
  // faces opposite forepaws, so resolve the two lanes together, newest first.
  let left=match.paws[0][0].mode==='recover'||match.paws[1][1].mode==='recover';
  let right=match.paws[0][1].mode==='recover'||match.paws[1][0].mode==='recover';
  const found=[undefined,undefined];
  for(let i=match.events.length-1;i>=0&&(left||right);i--){
    const e=match.events[i];
    if(t-e.t>=420)break;
    if(e.type!=='counter'&&e.type!=='hit'&&e.type!=='clash'&&e.type!=='block')continue;
    if(e.contact===0&&left){found[0]=e;left=false;}
    else if(e.contact===1&&right){found[1]=e;right=false;}
  }
  return found;
}
// Identify a genuine relaxation from existing game events, not a screenshot
// or previously rendered frame. An opponent's hit or a clash owns its clip.
// Camera-readable receiver motion should follow the actual contact load,
// including a controlled hold and the distinct short impact on release.
// A caught paw, passive guard and plain recovery never look like a shove.
export function pawReactionLoad(match,role,side){
  const mode=match.paws[role][side].mode;
  if(mode==='guard'||mode==='caught'||mode==='free'||mode==='regrip')return 0;
  const pressure=contactPressure(match,role,side);
  if(mode==='return')return .22;
  if(mode==='push')return clamp((pressure-.15)/.7);
  return pressure===1?.62:0;
}
export function unopposedGuardRelease(match,role,side){
  const paw=match.paws[role][side], lane=role===0?side:1-side;
  if(paw.mode!=='recover'||match.now-paw.since>=RELEASE_ARC_MS)return false;
  for(let i=match.events.length-1;i>=0;i--){
    const e=match.events[i];
    if(paw.since-e.t>GUARD)break;
    if(e.contact!==lane||e.t>paw.since)continue;
    if(['counter','block','hit','clash'].includes(e.type))return false;
    if(e.actor===role){
      if(e.type==='guard')return true;
      if(e.type==='push'||e.type==='regrip')return false;
    }
  }
  return false;
}
const start=new T.Vector3(),middle=new T.Vector3(),axis=new T.Vector3(),palmSide=new T.Vector3(),up=new T.Vector3();
const parent=new T.Quaternion(),bend=new T.Quaternion();
const retreatTarget=new T.Vector3(), retreatAxis=new T.Vector3(), retreatOrigin=new T.Vector3();
export function releaseRetreat(age,impactMs){
  // During the 90 ms impact pulse the paw is still loaded. Ease back
  // from the impact and return to neutral before the recovery timer ends.
  const phase=clamp((age-impactMs)/RELEASE_ARC_MS);
  return Math.sin(Math.PI*phase)**2;
}
// Reuse the articulated joints, leave the wrist and pad planted while the
// toes relax. Direction follows the pad's under-side, not the world axes.
function curlReleasedDigits(rig,name,age){
  if(age<=0||age>=280)return;
  const weight=Math.sin(Math.PI*age/280)**2;
  const limb=rig.limbs[name];
  limb.tip.getWorldPosition(start);
  palmSide.copy(limb.pad);
  limb.tip.localToWorld(palmSide).sub(start).normalize();
  for(let i=1;i<=4;i++){
    const a=rig.byName[name+'digit'+i+'a'],b=rig.byName[name+'digit'+i+'b'];
    a.getWorldPosition(start);b.getWorldPosition(middle);
    up.subVectors(middle,start).normalize();
    axis.crossVectors(up,palmSide);
    if(axis.lengthSq()<1e-6)continue;
    axis.normalize();
    a.parent.getWorldQuaternion(parent).invert();
    a.quaternion.premultiply(bend.setFromAxisAngle(axis.applyQuaternion(parent),weight*.30));
    // Curve the terminal joints by a smaller amount in the same active plane.
    a.getWorldQuaternion(parent).invert();
    axis.crossVectors(up,palmSide).normalize().applyQuaternion(parent);
    b.quaternion.premultiply(bend.setFromAxisAngle(axis,weight*.14));
  }
}

// Preserve the authored recoil clock, but do not cut between two clips
// that start or end with different wrist, head, and support positions.
// Time is the match clock, so suspension and frame cadence do not change it.
export function doubleClashPresentation(match,t){
  let lane0=null,lane1=null;
  for(let i=match.events.length-1;i>=0&&(!lane0||!lane1);i--){
    const e=match.events[i];
    if(t-e.t>=DOUBLE_CLASH_MS)break;
    if(e.type!=='clash'||e.t>t)continue;
    if(e.contact===0&&!lane0)lane0=e;
    else if(e.contact===1&&!lane1)lane1=e;
  }
  if(!lane0||!lane1||Math.abs(lane0.t-lane1.t)>120)return null;
  const first=Math.min(lane0.t,lane1.t), second=Math.max(lane0.t,lane1.t);
  const age=t-first;
  const influence=ease(Math.min(t-second, DOUBLE_CLASH_MS-age)/DOUBLE_CLASH_BLEND_MS);
  return {frame:149+Math.min(89,age*.17),influence};
}
export class DuelPose {
  constructor(assets) {
    this.assets = assets;
    this.group = new T.Group();
    this.rigs = [0, 1].map(() => makeActor(assets.template, assets.manifest));
    this.group.add(...this.rigs.map((r) => r.actor));
    this.targets = this.rigs.map(() => Object.fromEntries(names.map((n) => [n, new T.Vector3()])));
    this.clashBlend = {
      position:new T.Vector3(), rotation:new T.Quaternion(), pelvis:new T.Vector3(),
      joints:this.rigs[0].bones.map(()=>new T.Quaternion()),
    };
    this.loadByPaw = new Float64Array(4);
    this.loadPoint = new T.Vector3();
    this.headBefore = new T.Vector3();
    this.responseAxis = new T.Vector3();
    this.responseBasis = new T.Quaternion();
    this.responseRotation = new T.Quaternion();
    this.headAfter = new T.Vector3();
    this.headRest = this.rigs.map(rig=>rig.byName.head.position.clone());
    const index=this.rigs[0].bones.indexOf(this.rigs[0].byName.head);
    const weights=this.rigs[0].patches.FR.filter(([bone])=>bone===index);
    this.headAnchor=weights.length===1?new T.Vector3(...weights[0].slice(1,4)):null;
    this.reset();
  }
  reset() {
    this.loadByPaw.fill(0);
    this.loadAt = null;
    this.from = this.to = 0;
    this.stepStart = -1000;
    this.firstFoot = 0;
    this.starts = [
      { x: 0, z: 0 },
      { x: 0, z: 0 },
    ];
    this.lastPosition = 0;
    this.stepEvents = null;
    this.stepCursor = 0;
    this.lastMode = null;
    this.rejoinFrom = this.rejoinTo = this.finishFrom = this.introTo = null;
  }
  snapshot() {
    return {
      shift: this.group.position.x,
      rigs: this.rigs.map(rig => ({
        position: rig.actor.position.clone(),
        rotation: rig.actor.quaternion.clone(),
        pelvis: rig.bones[0].position.clone(),
        headPosition: rig.byName.head.position.clone(),
        joints: rig.bones.map(bone => bone.quaternion.clone()),
      })),
    };
  }
  blendTo(pose, amount) {
    this.rigs.forEach((rig, role) => {
      const from = pose.rigs[role];
      rig.actor.position.lerp(from.position, amount);
      rig.actor.quaternion.slerp(from.rotation, amount);
      rig.bones[0].position.lerp(from.pelvis, amount);
      rig.byName.head.position.lerp(from.headPosition, amount);
      rig.bones.forEach((bone, i) => bone.quaternion.slerp(from.joints[i], amount));
    });
  }
  pinPalms(match, releasing=0) {
    // Resolve the upper pair first, then repeat both pairs after their targets
    // have moved with the other rig. The neutral overtime endpoint uses this
    // same solver so it terminates where the first controllable frame starts.
    for (const name of ['FR', 'FL', 'FR', 'FL'])
      for (const [role, rig] of this.rigs.entries()) {
        if ((releasing&(1<<(role*2+(name==='FL'?0:1)))) || match?.paws[role][name === 'FL' ? 0 : 1].mode === 'regrip') continue;
        const goal = patchWorld(this.rigs[1 - role], name, this.targets[role][name]);
        pin(rig.limbs[name], goal);
      }
  }
  // The ordinary pin reveals which tactics really meet the other body.
  // Receive a press only on those lanes, without moving the held target.
  // This is a pose overlay: it does not feed the model of the match or the
  // contact tracker, and a released paw continues its own wrist arc.
  showReceivedLoad(match,paused) {
    const dt=paused||this.loadAt===null?0:Math.min(100,Math.max(0,match.now-this.loadAt));
    this.loadAt=match.now;
    const load=this.loadByPaw;
    for(const [role,rig] of this.rigs.entries())for(const [side,name] of foreNames.entries()){
      const index=role*2+side;
      const loadOnThisPaw=pawReactionLoad(match,role,side);
      const target=loadOnThisPaw&&
        padWorld(rig.limbs[name],this.loadPoint).distanceToSquared(this.targets[role][name])<4
        ?loadOnThisPaw:0;
      const previous=load[index];
      const weight=target+(previous-target)*2**(-dt/(target>previous?36:86));
      load[index]=weight<.0001?0:weight;
    }
    if(!load.some(Boolean)) return;
    for(const [role,rig] of this.rigs.entries()){
      const left=load[(1-role)*2], right=load[(1-role)*2+1];
      const strongest=Math.max(left,right);
      if(!strongest)continue;
      // The FR target contains a landmark weighted to the head. Rotate
      // around that landmark, not around the origin of the head bone;
      // otherwise the receiver moves the contact under a held paw.
      if(!this.headAnchor)continue;
      const head=rig.byName.head;
      this.headBefore.copy(this.headAnchor).applyQuaternion(head.quaternion);
      const away=this.responseAxis.copy(rig.actor.position).sub(this.rigs[1-role].actor.position);
      away.set(-away.y,away.x,0).normalize();
      head.parent.getWorldQuaternion(this.responseBasis).invert();
      away.applyQuaternion(this.responseBasis);
      head.quaternion.premultiply(this.responseRotation.setFromAxisAngle(away,.2*strongest));
      head.rotateX(.095*(left-right)*(role===0?1:-1));
      this.headAfter.copy(this.headAnchor).applyQuaternion(head.quaternion);
      head.position.add(this.headBefore).sub(this.headAfter);
    }
  }
  showReleaseGesture(rig,name,age,impact=true) {
    const motion=releaseRetreat(age,impact?COUNTER_IMPACT_MS:0);
    if(motion>1e-8){
      const limb=rig.limbs[name],bound=padWorld(limb,retreatOrigin);
      const ownShoulder=limb.upper.getWorldPosition(retreatAxis);
      ownShoulder.sub(bound);
      ownShoulder.z*=.4;
      if(ownShoulder.lengthSq()>1e-6){
        retreatTarget.copy(bound).addScaledVector(ownShoulder.normalize(),motion*(impact?15:10));
        retreatTarget.z-=motion*(impact?6:4);
        pin(limb,retreatTarget);
      }
    }
    curlReleasedDigits(rig,name,age);
    return motion>1e-8;
  }
  neutralPose(clip, frame) {
    this.rigs.forEach((rig,role)=>rig.byName.head.position.copy(this.headRest[role]));
    this.group.position.x = 0;
    this.group.updateMatrixWorld();
    this.rigs.forEach((rig, role) => sample(rig, clip, role, frame));
    this.pinPalms();
    return this.snapshot();
  }
  footstep(side, t) {
    const progress = clamp((t - this.stepStart) / 400);
    const fraction = clamp((progress - (side === this.firstFoot ? 0 : 0.5)) * 2);
    const from = this.starts[side];
    return {
      x: from.x + (this.to - from.x) * ease(fraction),
      z: from.z * (1 - ease(fraction)) + 6 * Math.sin(Math.PI * fraction),
    };
  }
  trackFootsteps(match) {
    // A throttled frame may arrive after more than one scoring window. Replay
    // each actual movement at its match-clock timestamp; do not re-time a
    // planted foot to the instant the renderer catches up.
    const events=match.events;
    if(this.stepEvents!==events){this.stepEvents=events;this.stepCursor=0;}
    while(this.stepCursor<events.length){
      const e=events[this.stepCursor++];
      if(e.type!=='move')continue;
      const position=Math.max(-8,Math.min(8,this.lastPosition+e.delta));
      if(position===this.lastPosition)continue;
      const feet=[this.footstep(0,e.t),this.footstep(1,e.t)];
      this.firstFoot=feet[1].z>feet[0].z?1:0;
      this.starts=feet;
      this.from+=(this.to-this.from)*ease((e.t-this.stepStart)/400);
      this.to=position*14;
      this.stepStart=e.t;
      this.lastPosition=position;
    }
  }
  apply(mode, elapsed, match, round) {
    const { clips, manifest } = this.assets;
    const fighting = mode === 'battle' || mode === 'paused';
    const t = match?.now ?? 0;
    const recoveryEvents=fighting?recentPawEvents(match,t):null;
    const baseClip = round % 2 ? 'low' : 'standard';
    let id = baseClip,
      frame = heldFrame(manifest.clips[id]) + 12;
    const normalFrame=frame+2*Math.sin(t/330);
    let clash=null;
    let stand = 1,
      shift = 0;
    if (mode === 'regroup' && this.lastMode !== mode) {
      // Take the last displayed pose, including the contact and floor
      // correction, before sampling a separate authored transition clip.
      this.rejoinFrom = this.lastMode === 'battle' || this.lastMode === 'paused' ? this.snapshot() : null;
      this.rejoinTo = this.neutralPose(clips[id], frame);
    }
    if (mode === 'intro' && elapsed > INTRO_END_MS - INTRO_BLEND_MS && !this.introTo) {
      // Anticipate the first controllable stance without delaying operation.
      this.introTo = this.neutralPose(clips[id], frame);
    }
    const ending = mode === 'finish' || mode === 'result';
    if (ending && this.lastMode !== 'finish' && this.lastMode !== 'result') {
      // A late input can leave either arm regripping when the match ends.
      // Begin the authored finish from the last pose the player actually saw.
      this.finishFrom = this.lastMode === 'battle' || this.lastMode === 'paused' ? this.snapshot() : null;
    }
    const finishMix = this.finishFrom && ending ? 1 - ease(elapsed / FINISH_IN_MS) : 0;
    if (mode === 'home' || mode === 'help' || mode === 'loading') {
      id = 'probe';
      frame = 148 + 13 * (1 + Math.sin(elapsed / 1700));
    } else if (mode === 'intro') {
      id = ['probe', 'dodge', 'sidestep', 'shoulder'][round % 4];
      frame = ease((elapsed - 1250) / 1750) * heldFrame(manifest.clips[id]);
      stand = ease((elapsed - 1250) / 1750);
    } else if (mode === 'regroup') {
      id = 'rejoin';
      frame = (manifest.clips[id].frames - 1) * (0.49 + 0.29 * ease(elapsed / REJOIN_MS));
      shift = (this.rejoinFrom?.shift ?? 0) * (1 - ease(elapsed / REJOIN_IN_MS));
    } else if (mode === 'finish' || mode === 'result') {
      id = baseClip;
      const f = ease(elapsed / 1050);
      frame = frame + f * (manifest.clips[id].frames - 1 - frame);
      stand = 1 - f;
    } else if (fighting) {
      clash=doubleClashPresentation(match,t);
      frame=normalFrame;
    }
    if(fighting)this.trackFootsteps(match);
    const step = clamp((t - this.stepStart) / 400);
    if (fighting) shift = this.from + (this.to - this.from) * ease(step);
    else if (ending) {
      shift = this.to * (1 - ease(elapsed / 950));
      if (finishMix) shift += (this.finishFrom.shift - shift) * finishMix;
    }
    this.rigs.forEach((rig,role)=>rig.byName.head.position.copy(this.headRest[role]));
    this.group.position.x = shift;
    this.group.updateMatrixWorld();
    for (const [role, rig] of this.rigs.entries()) {
      if(clash?.influence===1){
        sample(rig,clips.doublearch,role,clash.frame);
      }else{
        sample(rig,clips[id],role,frame);
        // Only the cross-fade needs two samples. Reuse the pose buffer.
        if(clash?.influence>0){
          const b=this.clashBlend;
          b.position.copy(rig.actor.position); b.rotation.copy(rig.actor.quaternion);
          b.pelvis.copy(rig.bones[0].position);
          rig.bones.forEach((bone,i)=>b.joints[i].copy(bone.quaternion));
          sample(rig,clips.doublearch,role,clash.frame);
          const normal=1-clash.influence;
          rig.actor.position.lerp(b.position,normal);
          rig.actor.quaternion.slerp(b.rotation,normal);
          rig.bones[0].position.lerp(b.pelvis,normal);
          rig.bones.forEach((bone,i)=>bone.quaternion.slerp(b.joints[i],normal));
        }
      }
      if (mode === 'intro' && elapsed < 1250) {
        const x = rig.actor.position.x,
          y = rig.actor.position.y,
          yaw = rig.actor.rotation.z;
        const duration = WALK_END_MS,
          walk = elapsed < duration;
        sample(
          rig,
          clips[walk ? 'walk' : 'idle'],
          0,
          walk ? (elapsed * 0.06) % 60 : ((elapsed - duration) * 0.06) % 240,
          1,
        );
        if (walk && elapsed > duration - WALK_BLEND_MS) {
          const old = rig.bones.map(b => b.quaternion.clone());
          const pelvis = rig.bones[0].position.clone();
          sample(rig, clips.idle, 0, 0, 1);
          const weight = 1 - ease((elapsed - duration + WALK_BLEND_MS) / WALK_BLEND_MS);
          rig.bones[0].position.lerp(pelvis, weight);
          rig.bones.forEach((bone, i) => bone.quaternion.slerp(old[i], weight));
        }
        rig.actor.rotation.set(0, 0, yaw);
        const dir = role === 0 ? -1 : 1;
        rig.actor.position.set(x + dir * 70 * (1 - ease(elapsed / duration)), y, 0);
        rig.byName.neck.rotateY(
          -0.2 * Math.sin(Math.PI * clamp((elapsed - duration) / (1250 - duration))),
        );
      }
      if ((mode === 'finish' || mode === 'result') && elapsed >= 1050) {
        const x = rig.actor.position.x,
          y = rig.actor.position.y,
          yaw = rig.actor.rotation.z;
        const winner = match.result.winner,
          eats = winner === role || winner === null,
          dir = role === 0 ? -1 : 1;
        const f = ease((elapsed - 1050) / 800);
        const walkAge = elapsed - 1050;
        const entry = walkAge < FINISH_WALK_BLEND_MS ? {
          positionZ: rig.actor.position.z,
          rotation: rig.actor.quaternion.clone(),
          pelvis: rig.bones[0].position.clone(),
          joints: rig.bones.map(bone => bone.quaternion.clone()),
        } : null;
        if(f<1)sample(rig,clips.walk,0,(walkAge*.06)%60,1);
        else {
          const idleAge=elapsed-1850;
          if(idleAge<135){
            // Blend the last walking pose into the stationary eating stance.
            // Position is still governed by the original eased route below.
            sample(rig,clips.walk,0,48,1);
            const old=rig.bones.map(b=>b.quaternion.clone());
            const pelvis=rig.bones[0].position.clone();
            sample(rig,clips.idle,0,(idleAge*.06)%240,1);
            const t=ease(idleAge/135);
            rig.bones[0].position.lerp(pelvis,1-t);
            for(let i=0;i<old.length;i++)rig.bones[i].quaternion.slerp(old[i],1-t);
          }else sample(rig,clips.idle,0,(idleAge*.06)%240,1);
        }
        rig.actor.rotation.set(0, 0, yaw);
        rig.actor.position.set(
          x + (dir * (eats ? 236 : 370) - x) * f,
          y + ((eats ? -96 : 20) - y) * f,
          0,
        );
        if (entry) {
          // The resolved stance and the first walking clip frame differ.
          // Blend only their presentation; keep the authored walk clock and route.
          const stance = 1 - ease(walkAge / FINISH_WALK_BLEND_MS);
          rig.actor.position.z = entry.positionZ * stance;
          rig.actor.quaternion.slerp(entry.rotation, stance);
          rig.bones[0].position.lerp(entry.pelvis, stance);
          rig.bones.forEach((bone,i)=>bone.quaternion.slerp(entry.joints[i],stance));
        }
        if (eats) {
          const goals = this.targets[role];
          for (const limb of names) padWorld(rig.limbs[limb], goals[limb]);
          const bite = ease((elapsed - 1460) / 650);
          for (const [bone, angle] of [
            ['loin1', -0.14],
            ['loin2', -0.15],
            ['chest', -0.25],
            ['neck', -0.25],
            ['head', -0.12],
          ]) {
            rig.byName[bone].rotateY(angle * bite);
          }
          rig.byName.jaw.rotateY(-0.07 * bite * (1 + Math.sin(elapsed / 140)));
          for (const limb of names) pin(rig.limbs[limb], goals[limb]);
          rig.byName.head.localToWorld(muzzle.fromArray(manifest.nose));
          const nearX = winner === null ? dir * 15 : 0,
            nearY = -101 + (winner === null ? dir * 6 : 0);
          rig.actor.position.x += (nearX - muzzle.x) * bite;
          rig.actor.position.y += (nearY - muzzle.y) * bite;
        }
      }
      if (fighting) {
        const targets = this.targets[role];
        for (const name of names) padWorld(rig.limbs[name], targets[name]);
        const motions = [0, 1].map((side) => {
          const contact = role === 0 ? side : 1 - side;
          return pawMotion(match.paws[role][side], recoveryEvents[contact], t, role);
        });
        const lean =
          motions.reduce(
            (sum, m) =>
              sum + (m ? (m.key === 'push' || m.key === 'counter' ? -1 : 1) * m.weight : 0),
            0,
          ) * 0.028;
        rig.byName.chest.rotateY(lean);
        rig.byName.pelvis.rotateY(lean * 0.35);
        for (const [side, letter] of ['L', 'R'].entries()) {
          const motion = motions[side];
          // Smooth only the reaction to a simultaneous clash. A user's
          // first input frame still uses the same shoulder cue and timing.
          if(clash&&motion?.key==='clash')motion.weight*=ease(motion.age/75);
          mixArm(rig, this.assets, role, letter, motion);
          if (motion?.key === 'regrip') {
            const goal = targets['F' + letter];
            const gesture=regripGesture(motion.age,motion.duration);
            const limb=rig.limbs['F'+letter];
            // Follow the animal's body axis, not the observer. While the paw is
            // released, draw it back from the other torso as it lifts. Keep the
            // authored starting/ending pose and the other three paw targets.
            const facing=rig.actor.rotation.z;
            goal.x-=gesture.withdraw*Math.cos(facing);
            goal.y-=gesture.withdraw*Math.sin(facing);
            goal.z+=gesture.height;
            limb.tip.rotateY(gesture.roll);
            pin(limb,goal);
          }
          if (step < 1 || lean) {
            // One hind foot supports while the other takes its half of the step.
            const foot = this.footstep(side, t);
            const goal = targets['H' + letter];
            goal.x += foot.x - shift;
            goal.z += foot.z;
            pin(rig.limbs['H' + letter], goal);
          }
        }
      }
    }
    if (fighting) {
      this.beforeCoatPin?.();
      this.pinPalms(match);
      this.showReceivedLoad(match,mode==='paused');
      let withdrawn=0;
      for(const [role,rig] of this.rigs.entries())for(const [side,name] of foreNames.entries()){
        const paw=match.paws[role][side];
        const lane=role===0?side:1-side, impact=recoveryEvents[lane];
        if(paw.mode==='recover'&&impact?.type==='counter'&&impact.actor===role&&impact.t===paw.since){
          if(this.showReleaseGesture(rig,name,t-paw.since,true))withdrawn|=1<<(role*2+side);
        }else if(unopposedGuardRelease(match,role,side)){
          if(this.showReleaseGesture(rig,name,t-paw.since,false))withdrawn|=1<<(role*2+side);
        }
      }
      // The other actor may touch skin influenced by the withdrawing arm.
      // Reconcile every remaining target, but never pin a withdrawing palm
      // back onto its old contact point.
      if(withdrawn)this.pinPalms(match,withdrawn);
    } else if (mode === 'regroup') {
      if (this.rejoinFrom && elapsed < REJOIN_IN_MS) this.blendTo(this.rejoinFrom, 1 - ease(elapsed / REJOIN_IN_MS));
      if (this.rejoinTo && elapsed > REJOIN_MS - REJOIN_OUT_MS)
        this.blendTo(this.rejoinTo, ease((elapsed - (REJOIN_MS - REJOIN_OUT_MS)) / REJOIN_OUT_MS));
    }
    if (mode === 'intro' && this.introTo && elapsed > INTRO_END_MS - INTRO_BLEND_MS)
      this.blendTo(this.introTo, ease((elapsed - INTRO_END_MS + INTRO_BLEND_MS) / INTRO_BLEND_MS));
    if (finishMix) this.blendTo(this.finishFrom, finishMix);
    this.lastMode = mode;
    return { stand, shift };
  }
}
