import test from 'node:test';
import assert from 'node:assert/strict';
import { visualPawLoad } from '../src/view/coat.js';
import { CoatField, LENGTH, MAX_DEPTH, signedSlide } from '../src/view/coat-field.js';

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
test('scratch pressure keeps the first tied direction, respects later release and resets cleanly', () => {
  const field = new CoatField(4);
  const paw = (indices, weights, pressure, slide) => ({indices,weights,pressure,slide});
  const left = paw([0,1], [1,.5], .75, [1,0]);
  const right = paw([0,2], [1,.5], .75, [-1,1]);
  const first = field.step(0,[left,right]);
  assert.deepEqual(first,[0,1,2]);
  assert.ok(field.slope[0]>0, 'equal later contact must not replace the first direction');
  assert.equal(field.slope[1],0);
  assert.ok(field.slope[4]<0 && field.slope[5]>0);
  const kept = new Float32Array(field.slope);
  assert.deepEqual(field.step(0,[right]),[], 'repeated stamp must not consume later contact');
  assert.deepEqual(field.slope, kept);
  field.step(250,[right]);
  assert.ok(field.slope[0]<0 && field.slope[1]>0, 'released left must not be retained by the scratch entry');
  field.reset();
  assert.deepEqual(field.step(0,[right]),[0,2]);
  assert.ok(field.slope[0]<0 && field.slope[1]>0);
  assert.equal(field.slope[2],0);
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

test('a long slide at the permitted reach clips continuously at the triangle boundary',async()=>{
  const {Vector3}=await import('three');
  const {projectContact}=await import('../src/view/coat-surface.js');
  const v=(x,y,z=0)=>new Vector3(x,y,z), radius=.027*LENGTH;
  const rest=[v(0,0),v(8,-8),v(8,8),v(16,0),v(8.1,-2,.02),v(16,0,.02),v(8.1,2,.02)];
  const seed={name:'FR',face:0,vertices:[0,1,2],bary:[1,0,0]};
  const graph={seed,faces:new Map([[0,seed.vertices],[1,[1,3,2]],[2,[4,5,6]]]),neighbors:new Map([[0,[1]],[1,[0]]])};
  const position=c=>c.vertices.reduce((p,i,j)=>p.addScaledVector(rest[i],c.bary[j]),v(0,0));
  let previous=seed;
  for(let x=7.5;x<=12;x+=.02){
    const current=projectContact(graph,i=>rest[i],v(x,0),previous.face,v(0,0));
    assert.notEqual(current.face,2,'must not cross to a disconnected overlapping surface');
    const p=position(current);
    assert.ok(Math.abs(p.x-Math.min(x,radius))<1e-7,`goal ${x}: x=${p.x}`);
    assert.ok(Math.abs(p.y)<1e-7);
    previous=current;
  }
  // Off-axis sphere intersects only part of the edge, not the whole face.
  const target=v(13,8);
  const clipped=position(projectContact(graph,i=>rest[i],target,1,v(0,0)));
  const expected=v(13,8).setLength(radius);
  assert.ok(clipped.distanceTo(expected)<1e-7,'closest permitted region is not the seed');
});

test('reach clipping handles disk, sloping edge and no intersection without changing the unbounded result',async()=>{
  const {Vector3,Quaternion}=await import('three');
  const {projectContact}=await import('../src/view/coat-surface.js');
  const v=(x,y,z=0)=>new Vector3(x,y,z), radius=.027*LENGTH;
  const seed={name:'FL',face:0,vertices:[0,1,2],bary:[.25,.25,.5]};
  const graph={seed,faces:new Map([[0,seed.vertices]]),neighbors:new Map()};
  const tr=v(126,-62,20), q=new Quaternion().setFromAxisAngle(v(-1,2,3).normalize(),.86);
  const transform=p=>p.clone().applyQuaternion(q).add(tr);
  const plane=[v(5,-12,4),v(20,0,4),v(5,12,4)];
  const project=(rest,target,anchor)=>projectContact(graph,i=>transform(rest[i]),transform(target),0,anchor&&transform(anchor));
  const xyz=(rest,c)=>c.vertices.reduce((p,i,k)=>p.addScaledVector(rest[i],c.bary[k]),v(0,0));
  const cross=Math.sqrt(radius**2-4**2);
  for(const [target,expected] of [[v(15,0,50),v(cross,0,4)],[v(-1,30,1),v(5,Math.sqrt(cross**2-25),4)]]){
    const out=project(plane,target,v(0,0));
    assert.ok(xyz(plane,out).distanceTo(expected)<1e-7);
    assert.ok(out.bary.every(x=>x>=-1e-10));
    assert.ok(Math.abs(out.bary.reduce((a,b)=>a+b)-1)<1e-10);
  }
  assert.ok(xyz(plane,project(plane,v(15,0,50),null)).distanceTo(v(15,0,4))<1e-8);
  for(const t of [plane.map(p=>p.clone().add(v(0,0,30))),[v(2,2),v(2,2),v(2,2)]])
    assert.deepEqual(project(t,v(15,0),v(0,0)),seed);
});

test('normal compression on a curved neighbor does not comb the fur sideways',async()=>{
  const {Vector3,Quaternion,Matrix4}=await import('three');
  const {trackedSlide,bindSlide}=await import('../src/view/coat-surface.js');
  const v=(x,y,z=0)=>new Vector3(x,y,z);
  const rest=[v(0,0,0),v(0,3,0),v(0,1,4)];
  for(const side of [1,-1]){
    const bind=v(1,0,0), bend=new Quaternion().setFromAxisAngle(v(0,0,1),side*.62);
    const matrix=new Matrix4().makeRotationY(side*.55).setPosition(v(80,90,30));
    const world=p=>p.clone().applyQuaternion(bend).applyMatrix4(matrix);
    const posed=rest.map(world), approach=bind.clone().applyQuaternion(bend);
    approach.setLength(.85);
    const actual=trackedSlide(rest,posed,approach,matrix,16);
    assert.ok(Math.hypot(...actual)<1e-10);
    const seed=bind.clone().transformDirection(matrix);
    const legacy=approach.clone().transformDirection(matrix).multiplyScalar(approach.length());
    legacy.addScaledVector(seed,-legacy.dot(seed));
    assert.ok(Math.hypot(...bindSlide(rest,posed,legacy))>.35,'fixture must reproduce obsolete false slide');
    for(const dt of [4,16,32]){
      const motion=v(.85,.30,-.20).applyQuaternion(bend);
      const mapped=trackedSlide(rest,posed,motion,matrix,dt);
      const scaled=Math.min(3,16/dt);
      assert.ok(Math.abs(mapped[0]-.30*scaled)<1e-10);
      assert.ok(Math.abs(mapped[1]+.20*scaled)<1e-10);
    }
  }
});

test('alternating independent contact searches do not borrow distances, faces, or returned output', async () => {
  const {contactPatch,projectContact}=await import('../src/view/coat-surface.js');
  const {Vector3}=await import('three');
  const p=(x,y,z=0)=>new Vector3(x,y,z);
  const graph=(n,x,length)=>{
    const rest=Array.from({length:n},()=>p(200,200));
    [rest[0],rest[1],rest[2],rest[3]]=[p(x,0),p(x,length),p(x+length,0),p(x+length,length)];
    const normals=rest.map(()=>p(0,0,1));
    const vertices=[0,2,1],other=[1,2,3],seed={name:'FR',face:0,vertices,bary:[1,0,0]};
    const faces=new Map([[0,vertices],[1,other]]);
    const fan=new Map([[0,[0]],[1,[0,1]],[2,[0,1]],[3,[1]]]);
    return {rest,normals,seed,faces,key:i=>i,incident:fan,neighbors:new Map([[0,[1]],[1,[0]]])};
  };
  const small=graph(4,0,3), resized=graph(256,25,28);
  const first=contactPatch(small,small.seed), saved=structuredClone(first);
  const other=contactPatch(resized,resized.seed);
  assert.ok(first.indices.includes(3));
  assert.deepEqual(other,{indices:[0],weights:[1]});
  const walk=g=>projectContact(g,i=>g.rest[i],g.rest[3],0,g.rest[0]);
  assert.equal(walk(small).face,1);
  assert.equal(walk(resized).face,0);
  for(let i=0;i<20;i++){
    assert.deepEqual(contactPatch(resized,resized.seed),other);
    assert.equal(walk(resized).face,0);
    assert.deepEqual(contactPatch(small,small.seed),saved);
    assert.equal(walk(small).face,1);
  }
  assert.deepEqual(first,saved,'returned arrays are not scratch buffers');
});
