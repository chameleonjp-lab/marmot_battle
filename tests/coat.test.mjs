import test from 'node:test';
import assert from 'node:assert/strict';
import { visualPawLoad } from '../src/view/coat.js';
import { CoatField, MAX_DEPTH, signedSlide } from '../src/view/coat-field.js';

test('overlapping paws use maximum pressure and releasing one does not erase the other', () => {
  const a = new CoatField(5), b = new CoatField(5);
  const paw = (i, pressure) => ({ indices: [i], weights: [1], pressure, slide: [1, 0] });
  a.step(0, [paw(1, 1), paw(1, .6), paw(2, .6)]);
  a.step(500, [paw(1, 1), paw(1, .6), paw(2, .6)]);
  assert.ok(a.depth(1) <= MAX_DEPTH);
  assert.ok(a.depth(2) > 0);
  assert.equal(a.depth(3), 0);
  assert.equal(b.depth(1), 0);
  const before = a.depth(1);
  a.step(500, []);
  assert.equal(a.depth(1), before);
  a.step(2000, [paw(2, .6)]);
  assert.equal(a.depth(1), 0);
  assert.equal(a.slope[2], 0);
  assert.ok(a.depth(2) > 0);
  a.reset();
  assert.equal(a.depth(2), 0);
});
test('world translation of both bodies is not surface sliding', () => {
  assert.deepEqual(signedSlide([2, 0], [2, 0]), [0, 0]);
  assert.deepEqual(signedSlide([3, -1], [2, 0]), [1, -1]);
});

// The same curved motion can cross an irregular mesh diagonal. In the flat
// affine control, changing the triangle cannot rotate the meaning of a slide.
test('slide transport is invariant across an irregular triangulation', async () => {
  const {bindSlide}=await import('../src/view/coat-surface.js');
  const {Vector3,Quaternion}=await import('three');
  const v=(x,y,z)=>new Vector3(x,y,z);
  const points=[v(1,0,0),v(1,6,0),v(1,1,4),v(1,-2,3)];
  for(const sign of [1,-1]){
    const q=new Quaternion().setFromAxisAngle(v(1,2,3).normalize(),sign*.8);
    const world=p=>p.clone().multiply(v(1,1.25,.7)).applyQuaternion(q);
    const delta=v(0,.21,-.37);
    const velocities=world(delta).addScaledVector(v(1,0,0).applyQuaternion(q),.62);
    const xyz=[];
    for(const ids of [[0,1,2],[0,2,3],[3,2,0]]){
      const rest=ids.map(i=>points[i]), posed=rest.map(p=>world(p).add(v(-30,12,51)));
      xyz.push(bindSlide(rest,posed,velocities));
    }
    for(const [y,z] of xyz){assert.ok(Math.abs(y-delta.y)<1e-12);assert.ok(Math.abs(z-delta.z)<1e-12);}
    const p=points[0];assert.deepEqual(bindSlide([p,p,p],[p,p,p],velocities),[0,0]);
  }
});

test('visual forepaw load separates a handoff at 30, 60 and 120 Hz', () => {
  for(const hz of [30,60,120]){
    let released=1, pressed=0;
    for(let i=0;i<hz/10;i++){
      released=visualPawLoad(released,0,1000/hz);
      pressed=visualPawLoad(pressed,1,1000/hz);
    }
    // After one tenth of a second the released limb no longer dominates
    // the display while activation of the newly loaded limb is unchanged.
    assert.ok(released<.15);
    assert.ok(Math.abs(pressed-(1-2**(-100/52)))<1e-12);
    assert.equal(visualPawLoad(released,1,0),released);
  }
});
