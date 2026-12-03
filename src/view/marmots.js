import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {makeActor,sample,mixArm,pawMotion,heldFrame,padWorld,pin} from './pose.js';
import {landscape,meadow} from './meadow.js';

const base='./assets/marmot/';
async function get(file){
  const r=await fetch(base+file);
  if(!r.ok) throw Error('Could not load '+file);
  return r;
}
let pending;
export function loadAssets(){
  if(!pending) pending=(async()=>{
    const [model,manifest]=await Promise.all([new GLTFLoader().loadAsync(base+'marmot-lite.glb'),get('rig.json').then(r=>r.json())]);
    const clips={};
    await Promise.all(Object.entries(manifest.clips).map(async ([id,clip])=>{
      const response=await get(id+'.bin.gz');
      const bytes=await response.arrayBuffer();
      // Servers may transparently decode .gz files before fetch delivers the body.
      const packed=new Uint8Array(bytes);
      const raw=packed[0]===31 && packed[1]===139
        ?await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer():bytes;
      if(raw.byteLength!==clip.frames*2000) throw Error('Invalid motion: '+id);
      clips[id]=new Float32Array(raw);
    }));
    return {template:model.scene,manifest,clips};
  })().catch(e=>{pending=null;throw e;});
  return pending;
}
const point=new T.Vector3(),focus=new T.Vector3();
const clamp=n=>Math.min(1,Math.max(0,n));
const ease=n=>{n=clamp(n);return n*n*(3-2*n);};
const names=['FL','FR','HL','HR'];
export class Arena {
  constructor(canvas,back,assets) {
    this.assets=assets;this.canvas=canvas;
    this.renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'low-power'});
    this.renderer.setPixelRatio(Math.min(devicePixelRatio,1.6));
    this.scene=new T.Scene();
    this.camera=new T.OrthographicCamera(-1,1,1,-1,1,4000);
    this.camera.up.set(0,0,1);
    const sun=new T.DirectionalLight(0xffe9bc,2.15);sun.position.set(-360,-450,700);
    this.scene.add(sun,new T.HemisphereLight(0xfff2d7,0xa09b74,1.75));
    this.group=new T.Group();this.scene.add(this.group);
    this.rigs=[0,1].map(()=>makeActor(assets.template,assets.manifest));
    this.group.add(...this.rigs.map(r=>r.actor));
    this.shadows=meadow(this.scene);landscape(back);
    this.targets=this.rigs.map(()=>Object.fromEntries(names.map(n=>[n,new T.Vector3()])));
    this.reset();
  }
  reset(){
    this.from=this.to=0;this.stepStart=-1000;this.lastClock=-1;this.stepSize=0;
    this.lastPosition=0;
  }
  resize() {
    const w=this.canvas.clientWidth,h=this.canvas.clientHeight;
    if(!w||!h)return;
    if(this.w===w&&this.h===h) return;
    this.w=w;this.h=h;this.renderer.setSize(w,h,false);
  }
  draw(mode,elapsed,match,round) {
    this.resize();
    if(!this.w||!this.h)return;
    const {clips,manifest}=this.assets;
    const fighting=mode==='battle'||mode==='paused';
    const t=match?.now??0;
    const baseClip=round%2?'low':'standard';
    let id=baseClip,frame=heldFrame(manifest.clips[id])+12;
    let stand=1,shift=0;
    if(mode==='home'||mode==='help'||mode==='loading'){
      id='probe';frame=148+13*(1+Math.sin(elapsed/1700));
    } else if(mode==='intro') {
      id=['probe','dodge','sidestep','shoulder'][round%4];
      frame=ease(elapsed/2200)*heldFrame(manifest.clips[id]);
      stand=ease(elapsed/2200);
    } else if(mode==='regroup'){
      id='rejoin';frame=(manifest.clips[id].frames-1)*(.49+.29*ease(elapsed/1250));
    } else if(mode==='finish'||mode==='result'){
      id='standard';const f=ease(elapsed/1250);frame=265+f*(manifest.clips[id].frames-266);stand=1-f;
    } else if(fighting){
      const latest=match.events.filter(e=>e.type==='clash'&&t-e.t<530);
      if(latest.some(e=>latest.some(other=>other.contact!==e.contact && Math.abs(other.t-e.t)<=120))){
        id='doublearch';frame=149+Math.min(89,(t-latest[0].t)*.17);
      } else frame+=2*Math.sin(t/330);
    }
    if(fighting&&this.lastPosition!==match.position){
      this.from=this.to;this.to=match.position*14;this.stepStart=t;this.lastPosition=match.position;
    }
    const step=clamp((t-this.stepStart)/400);
    if(fighting) shift=this.from+(this.to-this.from)*ease(step);
    else if(mode==='finish'||mode==='result') shift=this.to*(1-ease(elapsed/950));
    this.group.position.x=shift;
    this.group.updateMatrixWorld();
    for(const [role,rig] of this.rigs.entries()){
      sample(rig,clips[id],role,frame);
      if(mode==='home'||mode==='help') rig.actor.rotation.z+=0;
      if(mode==='finish'||mode==='result'){
        const f=ease(elapsed/1250),winner=match.result.winner;
        const dir=role===0?-1:1;
        rig.actor.position.x=rig.actor.position.x*(1-f)+dir*(winner===role||winner===null?198:365)*f;
        rig.actor.position.y-=f*(winner===role||winner===null?92:8);
        rig.byName.neck.rotateY(-.19*f);
      }
      const targets=this.targets[role];
      for(const name of names) padWorld(rig.limbs[name],targets[name]);
      if(fighting){
        for(const [side,letter] of ['L','R'].entries()){
          const contact=role===0?side:1-side;
          const event=match.events.findLast(e=>e.contact===contact && ['counter','hit','clash','block'].includes(e.type));
          const motion=pawMotion(match.paws[role][side],event,t);
          mixArm(rig,this.assets,role,letter,motion,frame);
          if(motion){
            const goal=targets['F'+letter];
            if(motion.key==='regrip') goal.z+=19*Math.sin(Math.PI*clamp(motion.age/850));
            pin(rig.limbs['F'+letter],goal);
          }
          if(step<1){
            // One hind foot supports while the other takes its half of the step.
            const lift=clamp((step-(side===0?0:.5))*2);
            const goal=targets['H'+letter];
            goal.x+=this.from+(this.to-this.from)*ease(lift)-shift;
            goal.z+=6*Math.sin(Math.PI*lift);
            pin(rig.limbs['H'+letter],goal);
          }
        }
      }
      const shadow=this.shadows[role];
      shadow.position.x=rig.actor.position.x+shift;shadow.position.y=rig.actor.position.y;
    }
    const aspect=this.w/this.h;
    const width=(mode==='home'||mode==='help'?665:705)+(1-stand)*260;
    const height=Math.max(330,width/aspect);
    this.camera.left=-height*aspect/2;this.camera.right=-this.camera.left;
    this.camera.top=height/2;this.camera.bottom=-height/2;
    focus.set(shift*.78,0,125-16*(1-stand));
    this.camera.position.copy(focus).add(point.set(-290,-1100,285));
    this.camera.lookAt(focus);this.camera.updateProjectionMatrix();
    this.renderer.render(this.scene,this.camera);
  }
  project(role,bone) {
    this.rigs[role].byName[bone].getWorldPosition(point).project(this.camera);
    return [(point.x+1)*50,(1-point.y)*50];
  }
}
