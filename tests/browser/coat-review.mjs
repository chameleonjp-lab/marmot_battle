import {build} from 'esbuild';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const revision=process.env.COAT_REVISION??'unbound-local';
const dest=resolve(process.env.COAT_EVIDENCE??'test-results/coat');

await mkdir(dest,{recursive:true});
const script=(await build({stdin:{resolveDir:resolve('.'),contents:`
  import {Vector3,Scene,BufferGeometry,Float32BufferAttribute,Mesh,ShaderMaterial,WebGLRenderTarget,LinearSRGBColorSpace,SRGBColorSpace,FrontSide,DoubleSide} from 'three';
  import {contactSightline} from './tests/browser/contact-sightline.mjs';
  import {contactPatch} from './src/view/coat-surface.js';
  import {CoatField} from './src/view/coat-field.js';
  import {contactPressure} from './src/view/coat.js';
  import {Arena} from './src/view/marmots.js';
  import {Match} from './src/battle/match.js';
  import {Opponent} from './src/battle/opponent.js';
  import {showBattle,placeBattleLabels} from './src/app.js';
  // Only the framing fixture uses an opponent that takes no actions, so a
  // real 0–0 deadline necessarily enters overtime in this browser context.
  if(location.pathname.startsWith('/framing-overtime/'))Opponent.prototype.through=()=>[];
  const draw=Arena.prototype.draw;
  const phase=location.pathname.includes('/fur/')?'fur':location.pathname.includes('/base/')?'base':'full';
  let furBudget=768;
  let arena,locked,tap,shoulder,delay,prev;
  const intervals=[], trace=[];
  document.addEventListener('pointerdown',e=>{
    if(arena&&e.target.matches('#pads [data-side="1"][data-action=push]')&&!tap){
      tap=performance.now();shoulder=arena.rigs[0].byName.scapulaR.quaternion.clone();
    }
  },true);
  Arena.prototype.draw=function(mode,elapsed,match,round,frozen){
    arena=this;
    if(locked)return;
    if(phase==='fur'&&this.coat&&!this.visualOnly){
      this.visualOnly=true;
      this.coat.apply=(mode,elapsed)=>this.coat.actors.forEach(a=>a.drawCards(furBudget));
    }
    draw.call(this,mode,elapsed,match,round,frozen);
    const now=performance.now();
    if(mode==='battle'){
      if(prev)intervals.push(now-prev);
      if(tap&&!delay&&shoulder.angleTo(this.rigs[0].byName.scapulaR.quaternion)>.01)delay=now-tap;
      prev=now;
    }else prev=0;
    if(mode!==trace.at(-1)?.mode)trace.push({mode,now,position:match?.position,result:match?.result});
  };
  window.countFrozenDraws=()=>{
    const original=arena.renderer.render;
    let count=0;
    arena.renderer.render=function(...args){count++;return original.apply(this,args);};
    window.frozenDraws=()=>count;
  };
  window.coatStats=()=>({active:!!arena?.coat, intervals,delay,trace,level:arena?.coat?.quality.level});
  window.coatDrawnCards=()=>arena.coat?.actors.map(a=>a.card.visible?a.card.geometry.drawRange.count/6:0)??[0,0];
  window.coatQualityProbe=()=>{
    const q=arena.coat.quality;
    q.reset();
    for(let t=0;t<=13400;t+=300)q.sample(t);
    return q.level;
  };
  window.coatTransitionProbe=()=>{
    // Use the real renderer and timed match state; force just the slow-frame
    // observation. Then pause with both sides still physically loaded.
    locked=true;
    const q=arena.coat.quality, original=q.sample, m=new Match();
    arena.reset({freshMatch:true});
    q.reset();
    for(let t=0;t<=5100;t+=40)q.sample(t);
    q.sample=()=>{};
    const commands=[{t:0,actor:0,side:0,action:'push'},{t:0,actor:1,side:1,action:'guard'}];
    const rows=[];
    try{
      for(const [mode,t] of [['battle',0],['battle',32],['battle',64],['paused',64],['paused',64],
        ['battle',96],['battle',128],['battle',160],['battle',192],['battle',224],['battle',256]]){
        m.advanceTo(t,t===0?commands:[]);
        draw.call(arena,mode,t,m,0);
        rows.push({mode,t,budgets:coatDrawnCards(),pressure:arena.coat.actors.map(a=>Math.max(...a.field.pressure)),
          contacts:[...arena.coat.contacting]});
      }
      return rows;
    }finally{q.sample=original;arena.reset({freshMatch:true});locked=false;}
  };
  window.runCoatBenchmark=async(ms=30000,budget=768)=>{
    // Diagnostic only. Keep the camera and context fixed and replay the same
    // nine-second active excerpt repeatedly, resetting only between excerpts.
    if(!Number.isFinite(ms)||ms<=0)throw Error('Invalid benchmark duration');
    if(![768,256,0].includes(budget))throw Error('Unsupported fixed coat budget');
    const activeCoat=!!arena?.coat;
    if(!globalThis.isSecureContext)throw Error('Trusted HTTPS or loopback required');
    if(activeCoat!==(phase!=='base'))throw Error('Expected coat was not loaded or base includes coat');
    if(locked)throw Error('A diagnostic is already using the renderer');
    if(document.querySelector('#game').dataset.mode!=='home')throw Error('Return to Home before measuring');
    const quality=arena.coat?.quality;
    const previous=quality?{sample:quality.sample,level:quality.level,fade:quality.fade??null}:null;
    const previousBudget=furBudget;
    const initial={width:innerWidth,height:innerHeight,dpr:devicePixelRatio};
    const intervals=[],latencies=[];
    const excerptMs=9000;
    let start,measureStart,prior,round=-1,m,prevElapsed,trigger,shoulder,frames,warmupMs;
    let observedCards;
    let rejectTrial,frameRequest;
    const abort=reason=>rejectTrial?.(Error(reason));
    const invalidate=()=>abort('visibility changed');
    const resized=()=>abort('viewport changed');
    const pageHidden=()=>abort('page suspended');
    const canvas=arena.canvas;
    const lost=()=>abort('WebGL context lost');
    if(!arena.renderer.getContext()||arena.renderer.getContext().isContextLost())throw Error('WebGL unavailable');
    locked=true;
    furBudget=budget;
    if(quality){quality.sample=()=>{};quality.level=budget;quality.fade=null;}
    document.addEventListener('visibilitychange',invalidate);
    window.addEventListener('resize',resized);
    window.addEventListener('pagehide',pageHidden);
    canvas.addEventListener('webglcontextlost',lost);
    try{
      await new Promise((done,reject)=>{
        rejectTrial=reject;
        const tick=stamp=>{
          if(document.hidden || initial.width!==innerWidth || initial.height!==innerHeight || initial.dpr!==devicePixelRatio)
            return reject(Error('document hidden or viewport changed'));
          if(document.querySelector('#game').dataset.mode!=='home')return reject(Error('Home left during benchmark'));
          start??=stamp;
          const age=stamp-start;
          const cycle=Math.floor(age/excerptMs),elapsed=Math.round(age-cycle*excerptMs);
          if(cycle>round+1)return reject(Error('missed a complete benchmark excerpt'));
          if(cycle!==round){
            round=cycle;arena.reset();m=new Match();prevElapsed=-1;trigger=null;frames=0;
          }
          const cmds=[{t:1300,actor:0,side:1,action:'push'},{t:1400,actor:0,side:0,action:'regrip'},
            {t:3400,actor:1,side:0,action:'push'},{t:3400,actor:0,side:1,action:'push'}];
          if(elapsed>=1300&&prevElapsed<1300){
            shoulder=arena.rigs[0].byName.scapulaR.quaternion.clone();trigger=stamp;
          }
          m.advanceTo(elapsed,cmds.filter(c=>c.t>prevElapsed&&c.t<=elapsed));
          if(m.phase!=='battle')return reject(Error('benchmark excerpt left active play'));
          try{draw.call(arena,'battle',elapsed,m,0);}catch(error){reject(error);return;}
          if(trigger!==null){
            frames++;
            if(shoulder.angleTo(arena.rigs[0].byName.scapulaR.quaternion)>.01){
              if(cycle>0)latencies.push({frames,ms:stamp-trigger});trigger=null;
            }
          }
          // Warm up one entire sequence including both contact patterns.
          const cards=window.coatDrawnCards(), expected=activeCoat?budget:0;
          if(cards.length!==2||cards.some(n=>n!==expected))
            return reject(Error('Actual rendered coat budget differs from the requested trial'));
          if(cycle>0){
            observedCards=cards;
            if(measureStart===undefined){measureStart=stamp;warmupMs=age;}
            else intervals.push(stamp-prior);
          }
          prior=stamp;prevElapsed=elapsed;
          if(measureStart!==undefined&&stamp-measureStart>=ms){done();return;}
          frameRequest=requestAnimationFrame(tick);
        };
        frameRequest=requestAnimationFrame(tick);
      });
      const sorted=intervals.slice().sort((a,b)=>a-b);
      return {sampleMs:intervals.reduce((sum,ms)=>sum+ms,0),p95:sorted[Math.ceil(sorted.length*.95)-1],
        frames:intervals.length,latencies,quality:arena.coat?.quality.level??0,
        budget,observedCards,activeCoat,secureContext:globalThis.isSecureContext,warmupMs,activeExcerpts:round,width:innerWidth,height:innerHeight,dpr:devicePixelRatio,phase,ua:navigator.userAgent};
    }finally{
      cancelAnimationFrame(frameRequest);
      document.removeEventListener('visibilitychange',invalidate);
      window.removeEventListener('resize',resized);
      window.removeEventListener('pagehide',pageHidden);
      canvas.removeEventListener('webglcontextlost',lost);
      arena.reset();
      if(quality){
        quality.sample=previous.sample;
        quality.level=previous.level;
        quality.fade=previous.fade;
      }
      furBudget=previousBudget;
      locked=false;
    }
  };
  window.sceneFraming=(mode,round,t,winner=null)=>{
    locked=true;
    arena.reset();
    const m=new Match();
    if(mode==='finish'||mode==='result'){
      m.position=winner===null?0:winner===0?5:-5;
      m.finish('time');
    }
    draw.call(arena,mode,t,m,round);
    const canvas=arena.renderer.domElement;
    const v=new Vector3(), rows=[];
    arena.rigs.forEach((r,i)=>{
      const coat=arena.coat.actors[i];coat.syncSkin();
      const min=[Infinity,Infinity],max=[-Infinity,-Infinity];
      r.actor.traverse(o=>{
        if(!o.isSkinnedMesh)return;
        const skin=coat.sampler(o),p=skin.position;
        for(let j=0;j<p.count;j++){
          skin.point(j,v,p.getX(j),p.getY(j),p.getZ(j)).project(arena.camera);
          min[0]=Math.min(min[0],(v.x+1)*canvas.width/2);max[0]=Math.max(max[0],(v.x+1)*canvas.width/2);
          min[1]=Math.min(min[1],(1-v.y)*canvas.height/2);max[1]=Math.max(max[1],(1-v.y)*canvas.height/2);
        }
      });
      rows.push({min,max});
    });
    return {rows,canvas:[canvas.width,canvas.height],view:[arena.camera.top,arena.camera.bottom,arena.camera.left,arena.camera.right]};
  };
  window.captureAngle=(i,role=0)=>{
    if(!arena)return; locked=true;
    arena.reset();
    for(const r of arena.rigs)r.actor.visible=true;
    draw.call(arena,'intro',450,new Match(),0);
    const r=arena.rigs[role], other=arena.rigs[1-role];
    const cam=arena.camera.clone();
    const details=['head','head','head','palmL','palmL','footL','footL','neck','scapulaL','tail1'];
    const target=r.byName[details[i-18]??'chest'].getWorldPosition(new Vector3());
    const f=new Vector3(-1,0,0).applyQuaternion(r.actor.quaternion);
    const right=new Vector3(0,1,0).applyQuaternion(r.actor.quaternion);
    const deg=Math.PI/180;
    const yaws=[0,45,90,135,180,225,270,315,0,0,45,135,225,315,45,135,225,315,0,270,315,270,270,270,270,290,250,225];
    // At 450 ms the centre of the posed animal (including whiskers and
    // tail) is 39 units behind and 41 below the chest. Keep identical
    // framing across variants, independent of how long their hair is.
    if(i<18){target.addScaledVector(f,-39);target.z-=41;}
    const pitch=i===8?90:i===9?-90:i>=10&&i<=13?35:i>=14&&i<=17?-35:i===21||i===23?45:i===22||i===24?-50:0;
    const yaw=yaws[i]*deg, elev=pitch*deg;
    const dir=f.clone().multiplyScalar(Math.cos(yaw)).addScaledVector(right,Math.sin(yaw));
    cam.position.copy(target).addScaledVector(dir,680*Math.cos(elev));cam.position.z+=680*Math.sin(elev);
    cam.up.set(0,0,1);
    if(Math.abs(pitch)===90)cam.up.copy(f).multiplyScalar(pitch>0?1:-1);
    cam.lookAt(target);
    const h=i<18?Math.max(470,470*arena.h/arena.w):[145,145,145,85,85,95,95,145,175,175][i-18];
    cam.left=-h*arena.w/arena.h/2;cam.right=-cam.left;cam.top=h/2;cam.bottom=-h/2;cam.updateProjectionMatrix();
    // Stones and the shadow planes can obscure the underside. Only
    // isolate this shot. The next duel needs both animals and the meadow.
    const card=arena.coat?.actors[role].card;
    const hidden=[other.actor,...arena.scene.children.filter(o=>o.isMesh&&o!==card&&o.visible)];
    let result;
    try{
      for(const o of hidden)o.visible=false;
      arena.renderer.render(arena.scene,cam);
      const gl=arena.renderer.getContext();
      const width=gl.drawingBufferWidth,height=gl.drawingBufferHeight;
      const rgba=new Uint8Array(width*height*4);
      gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
      let pixels=0,margin=Math.min(width,height);
      for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(rgba[(y*width+x)*4+3]){
        pixels++;
        margin=Math.min(margin,x,y,width-1-x,height-1-y);
      }
      result={role,angle:i+1,width,height,pixels,margin};
    }finally{
      for(const o of hidden)o.visible=true;
    }
    if(!arena.rigs.every(r=>r.actor.visible))throw Error('angle left a duel actor hidden');
    return result;
  };
  window.measureEffortCue=()=>{
    const {renderer,scene,camera,coat}=arena;
    const canvas=renderer.domElement, target=document.createElement('canvas');
    target.width=canvas.width;target.height=canvas.height;
    const ctx=target.getContext('2d',{willReadFrequently:true});
    const snapshot=()=>{
      renderer.render(scene,camera);
      ctx.clearRect(0,0,target.width,target.height);
      ctx.drawImage(canvas,0,0);
      return ctx.getImageData(0,0,target.width,target.height).data;
    };
    const withCue=snapshot(), saved=coat.actors.map(a=>a.load.value.clone());
    coat.actors.forEach(a=>a.load.value.set(0,0));
    const withoutCue=snapshot();
    for(let i=0;i<saved.length;i++)coat.actors[i].load.value.copy(saved[i]);
    renderer.render(scene,camera);
    let visible=0, peak=0;
    for(let i=0;i<withCue.length;i+=4){
      const delta=Math.max(...[0,1,2].map(k=>Math.abs(withCue[i+k]-withoutCue[i+k])));
      if(delta>=10)visible++;
      peak=Math.max(peak,delta);
    }
    return {visible,peak,viewport:[target.width,target.height],load:saved.map(x=>x.toArray())};
  };
  // Test-only ID pass: direct view of a specific palm and its opposed
  // receiving patch, not the change in shoulder/forearm lighting.
  window.measurePalmDepth=(key,isolate=false)=>{
    const {renderer,scene,camera,coat}=arena;
    const role=key>>1,k=key%2,a=coat.actors[role],other=coat.actors[1-role],contact=coat.active.get(key);
    const name=coat.contacts[k].name, letter=name[1];
    const xyz=new Vector3();
    const buffers=(owner,o,mark)=>{
      const {position}=o.geometry.attributes, index=o.geometry.index, sam=owner.sampler(o);
      const positions=[], strength=[], cache=new Map();
      for(let i=0;i<index.count;i+=3){
        const ids=[index.getX(i),index.getX(i+1),index.getX(i+2)];
        const weights=ids.map(mark);
        if(Math.max(...weights)<=.10)continue;
        for(const [j,id] of ids.entries()){
          if(!cache.has(id)){
            xyz.fromBufferAttribute(position,id);
            if(o===owner.mesh){
              cache.set(id,owner.vertex(id,new Vector3(),owner.state.getX(id)));
            }else cache.set(id,sam.point(id,new Vector3(),xyz.x,xyz.y,xyz.z));
          }
          const p=cache.get(id);positions.push(p.x,p.y,p.z);strength.push(weights[j]);
        }
      }
      return {positions,strength};
    };
    const parts=[];
    a.syncSkin();other.syncSkin();
    a.rig.actor.traverse(o=>{
      if(!o.isSkinnedMesh)return;
      const {skinIndex,skinWeight}=o.geometry.attributes;
      const paw=o.skeleton.bones.map(b=>{
        const n=b.name.replace(/^A_/,'');return n==='palm'+letter||n.startsWith(name+'digit');
      });
      const weights=Array.from({length:skinWeight.count},(_,i)=>[0,1,2,3].reduce((sum,j)=>
        sum+(paw[skinIndex.getComponent(i,j)]?skinWeight.getComponent(i,j):0),0));
      parts.push(buffers(a,o,i=>Math.max(0,(weights[i]-.35)/.65)));
    });
    const result={active:!!contact,palm:null,patch:null,pressure:contact?contactPressure(clip,role,k):0};
    if(isolate&&contact){
      // Orthographic camera rays are parallel, including at the image edges.
      result.sightline=contactSightline(camera.getWorldDirection(new Vector3()).negate(),coat,key);
    }
    const target=new WebGLRenderTarget(renderer.domElement.width,renderer.domElement.height,{depthBuffer:true});
    target.texture.colorSpace=LinearSRGBColorSpace;
    const original=renderer.getRenderTarget(), auto=renderer.autoClear;
    const read=()=>{const buf=new Uint8Array(target.width*target.height*4);renderer.readRenderTargetPixels(target,0,0,target.width,target.height,buf);return buf;};
    const shade=new ShaderMaterial({
      vertexShader:'attribute float strength; varying float vStrength; void main(){vStrength=strength;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader:'varying float vStrength; void main(){if(vStrength<.10)discard;gl_FragColor=vec4(1.,0.,1.,1.);}',
      depthWrite:false,polygonOffset:true,polygonOffsetFactor:-.1,polygonOffsetUnits:-1,
    });
    const count=(before,after)=>{
      let count=0;
      for(let j=0;j<after.length;j+=4)if(after[j]===255&&after[j+1]===0&&after[j+2]===255 &&
        (!before||before[j]!==255||before[j+1]!==0||before[j+2]!==255))count++;
      return count;
    };
    // Keep the actual camera and ID geometry. Removing a rig for one depth
    // pass also requires removing its independent scene-level coat cards.
    const hiddenBy=(front,normal,attackerOnly,receiverOnly)=>{
      const hit=(pixels,i)=>pixels[i]===255&&pixels[i+1]===0&&pixels[i+2]===255;
      const counts={attacker:0,receiver:0,both:0,unexplained:0};
      for(let i=0;i<front.length;i+=4){
        if(!hit(front,i)||hit(normal,i))continue;
        const self=!hit(attackerOnly,i),opponent=!hit(receiverOnly,i);
        counts[self?(opponent?'both':'attacker'):(opponent?'receiver':'unexplained')]++;
      }
      return counts;
    };
    const canvas=renderer.domElement.getBoundingClientRect();
    const cues=Array.from(document.querySelectorAll('.contact:not([hidden])'),el=>el.getBoundingClientRect());
    const underCues=pixels=>{
      let total=0;
      for(let i=0;i<pixels.length;i+=4){
        if(pixels[i]!==255||pixels[i+1]!==0||pixels[i+2]!==255)continue;
        const x=canvas.left+((i/4)%target.width+.5)*canvas.width/target.width;
        const y=canvas.bottom-(Math.floor(i/4/target.width)+.5)*canvas.height/target.height;
        if(cues.some(r=>x>=r.left&&x<r.right&&y>=r.top&&y<r.bottom))total++;
      }
      return total;
    };
    const sample=parts=>{
      const idScene=new Scene(), geometry=new BufferGeometry();
      geometry.setAttribute('position',new Float32BufferAttribute(parts.flatMap(p=>p.positions),3));
      geometry.setAttribute('strength',new Float32BufferAttribute(parts.flatMap(p=>p.strength),1));
      const mesh=new Mesh(geometry,shade);mesh.frustumCulled=false;idScene.add(mesh);
      try{
        renderer.autoClear=true;
        renderer.render(scene,camera);const before=read();
        renderer.autoClear=false;
        shade.depthTest=true;shade.side=FrontSide;renderer.render(idScene,camera);
        const normal=read(), visible=count(before,normal);
        const omit=actor=>{
          const root=actor.rig.actor,card=actor.card;
          const bodyVisible=root.visible,coatVisible=card.visible;
          try{
            root.visible=card.visible=false;
            renderer.autoClear=true;renderer.render(scene,camera);
            renderer.autoClear=false;renderer.render(idScene,camera);
            return read();
          }finally{root.visible=bodyVisible;card.visible=coatVisible;}
        };
        const attackerOnly=isolate&&omit(other), receiverOnly=isolate&&omit(a);
        // Vary one diagnostic setting at a time. A zero/positive ratio by
        // itself cannot tell an away-facing patch from an obstructed patch.
        renderer.autoClear=true;renderer.render(scene,camera);
        renderer.autoClear=false;shade.side=DoubleSide;renderer.render(idScene,camera);
        const eitherWithDepth=count(before,read());
        renderer.autoClear=true;
        shade.depthTest=false;shade.side=FrontSide;renderer.render(idScene,camera);const front=read(),frontPotential=count(null,front);
        shade.side=DoubleSide;renderer.render(idScene,camera);const potential=count(null,read());
        return {visible,potential,frontPotential,eitherWithDepth,underCues:underCues(normal),
          hiddenBy:isolate?hiddenBy(front,normal,attackerOnly,receiverOnly):null};
      }finally{geometry.dispose();}
    };
    try{
      renderer.setRenderTarget(target);
      result.palm=sample(parts);
      if(contact){
        const p=contactPatch(coat.graphs[k],contact);
        const w=new Map(p.indices.map((id,n)=>[id,p.weights[n]]));
        result.patch=sample([buffers(other,other.mesh,id=>w.get(id)??0)]);
      }
      return result;
    }finally{renderer.setRenderTarget(original);renderer.autoClear=auto;target.dispose();shade.dispose();}
  };
  // Re-run only the receiver's material response, without one palm's pressure
  // history. Do not re-pose either animal, change the camera or expose hidden geometry.
  window.trackCoatAttribution=()=>{
    const {coat}=arena;
    return coat.actors.map((actor,i)=>{
      const live=actor.field, role=1-i;
      const independent=[new CoatField(live.pressure.length),new CoatField(live.pressure.length)];
      const update=actor.update.bind(actor), reset=live.reset.bind(live);
      live.reset=()=>{independent.forEach(f=>f.reset());return reset();};
      actor.update=(t,paws)=>{
        const keys=[0,1].filter(k=>coat.active.has(role*2+k)&&contactPressure(clip,role,k)>0);
        if(keys.length!==paws.length)throw Error('Cannot associate exact pressure events with their paws');
        independent.forEach((f,k)=>f.step(t,paws.filter((p,j)=>keys[j]!==k)));
        return update(t,paws);
      };
      return independent;
    });
  };
  let attribution;
  window.enableCoatAttribution=()=>{
    // A pending application frame can reach Arena.draw before the synthetic
    // replay assigns its Match. Don't let a live frame enter the test hooks.
    locked=true;
    attribution=trackCoatAttribution();
  };
  window.measureActualCoat=(key,forceControl=false)=>{
    const {renderer,scene,camera,coat}=arena, actor=coat.actors[1-(key>>1)];
    const substitute=attribution[1-(key>>1)][key%2];
    const state=actor.state, original=state.array.slice();
    const budget=actor.card.geometry.drawRange.count/6;
    const cards=actor.cardP.array.slice(), normals=actor.cardN.array.slice();
    const target=new WebGLRenderTarget(renderer.domElement.width,renderer.domElement.height,
      {samples:Math.min(4,renderer.capabilities.maxSamples)});
    target.texture.colorSpace=SRGBColorSpace;
    const old=renderer.getRenderTarget();
    const read=()=>{
      // The previous read binds the resolved framebuffer; select the MSAA
      // draw target again so the next resolve cannot return stale pixels.
      renderer.setRenderTarget(target);
      renderer.render(scene,camera);
      const bytes=new Uint8Array(target.width*target.height*4);
      renderer.readRenderTargetPixels(target,0,0,target.width,target.height,bytes);
      return bytes;
    };
    const counts=(on,off)=>{
      let peak=0, changed=0,strong=0, silhouette=0;
      for(let i=0;i<on.length;i+=4){
        const n=Math.max(Math.abs(on[i]-off[i]),Math.abs(on[i+1]-off[i+1]),Math.abs(on[i+2]-off[i+2]));
        peak=Math.max(peak,n);
        if(n>=3)changed++;
        if(n>=10)strong++;
        if(on[i+3]!==off[i+3])silhouette++;
      }
      return {peak,changed,strong,silhouette};
    };
    let changedVertices=0,maxDepthDelta=0;
    try {
      renderer.setRenderTarget(target);
      const on=read();
      let opaque=0;
      for(let i=3;i<on.length;i+=4)opaque+=on[i]>0;
      if(opaque<target.width*target.height*.005)throw Error('Readback has no rendered animals');
      const floor=new Map(actor.floor.map((j,i)=>[j,actor.floorState?.[i]??0]));
      // Preserve every non-palm contribution, such as a coat touching the floor.
      const changedIds=forceControl
        ? Array.from({length:state.count},(_,k)=>k).filter(k=>actor.data.bytes[k*6+3]>0)
        : new Set([...actor.field.live,...substitute.live]);
      for(const j of changedIds){
        const v=j*4,d=substitute.depth(j),c=forceControl ? .85 : Math.max(substitute.compression[j],floor.get(j)??0);
        const x=substitute.slope[j*2],y=substitute.slope[j*2+1];
        if(Math.abs(original[v]-d)+Math.abs(original[v+1]-c)+Math.abs(original[v+2]-x)+Math.abs(original[v+3]-y)<.000002)continue;
        maxDepthDelta=Math.max(maxDepthDelta,Math.abs(original[v]-d));changedVertices++;
        state.setXYZW(j,d,c,x,y);
      }
      state.clearUpdateRanges();state.needsUpdate=true;actor.drawCards(budget);
      const off=read();
      // Restore before the next capture; prove our instrumentation cannot
      // influence subsequent ordinary frames or report nondeterministic noise.
      state.array.set(original);state.needsUpdate=true;actor.drawCards(budget);
      const restored=read(), control=counts(on,restored);
      const intact=actor.cardP.array.every((v,i)=>v===cards[i])&&actor.cardN.array.every((v,i)=>v===normals[i]);
      if(!intact||control.peak!==0||control.silhouette!==0)throw Error('Pressure-only diagnostic did not restore exact render');
      return {changedVertices,maxDepthDelta,viewport:[target.width,target.height],...counts(on,off),control};
    }finally{
      state.array.set(original);state.clearUpdateRanges();state.needsUpdate=true;
      actor.cardP.array.set(cards);actor.cardN.array.set(normals);actor.cardP.needsUpdate=true;actor.cardN.needsUpdate=true;
      renderer.setRenderTarget(old);target.dispose();
    }
  };
  window.captureGroundFinish=()=>{
    locked=true;
    const m=new Match();m.advanceTo(60000);
    if(!m.result){m.overtime();m.advanceTo(8000);}
    arena.reset();arena.coat.quality.sample=()=>{};arena.coat.quality.level=768;
    for(let t=0;t<=2120;t+=20)draw.call(arena,'finish',t,m,0);
    const rows=arena.coat.actors.map(a=>{
      let samples=0,min=Infinity;
      for(let i=0;i<768;i++){
        const z=k=>a.cardP.getZ(i*4+k);
        if(Math.min(z(0),z(1))<0)continue;
        samples++;min=Math.min(min,z(2),z(3));
      }
      return {samples,min};
    });
    return {time:2120,rows,quality:arena.coat.quality.level};
  };
  window.groundFramePng=()=>{
    // Read the same frozen pose from the renderer, not Chromium's compositor:
    // screenshot retries can wait on real animation frames under a paused clock.
    const {renderer,scene,camera,canvas}=arena;
    const {width,height}=canvas;
    if(!width||!height)throw Error('Empty finish render');
    const target=new WebGLRenderTarget(width,height,{samples:Math.min(4,renderer.capabilities.maxSamples)});
    target.texture.colorSpace=SRGBColorSpace;
    const saved=renderer.getRenderTarget(),rgba=new Uint8Array(width*height*4);
    try{
      renderer.setRenderTarget(target);renderer.render(scene,camera);
      renderer.readRenderTargetPixels(target,0,0,width,height,rgba);
    }finally{renderer.setRenderTarget(saved);target.dispose();}
    const layer=document.createElement('canvas');layer.width=width;layer.height=height;
    const desk=layer.getContext('2d'),frame=desk.createImageData(width,height);
    const stride=width*4;
    for(let j=0;j<height;j++)frame.data.set(rgba.subarray(j*stride,(j+1)*stride),(height-1-j)*stride);
    const visible=rgba.reduce((n,e,i)=>n+(i%4===3&&e>0),0);
    if(visible<width*height*.005)throw Error('Finish target rendered no marmot pixels');
    desk.putImageData(frame,0,0);
    const output=document.createElement('canvas');output.width=width;output.height=height;
    const ctx=output.getContext('2d'),ground=document.querySelector('#land');
    ctx.drawImage(ground,0,0,width,height);ctx.drawImage(layer,0,0);
    return {png:output.toDataURL('image/png').split(',')[1],width,height,visible};
  };
  window.checkCoatUpload=()=>{
    locked=true;
    const {renderer,scene,camera,coat}=arena;
    const gl=renderer.getContext(), a=coat.actors[0];
    a.mesh.frustumCulled=false;
    const sub=gl.bufferSubData;
    let buffer;
    const original=a.state.array;
    const uploads=[];
    gl.bufferSubData=function(target,offset,src,...rest){
      if(src===original){
        buffer=gl.getParameter(gl.ARRAY_BUFFER_BINDING);
        uploads.push({offset,bytes:(rest[1]??src.length)*4});
      }
      return sub.call(this,target,offset,src,...rest);
    };
    const read=i=>{
      const scratch=new Float32Array(1),old=gl.getParameter(gl.COPY_READ_BUFFER_BINDING);
      gl.bindBuffer(gl.COPY_READ_BUFFER,buffer);
      gl.getBufferSubData(gl.COPY_READ_BUFFER,i*16,scratch);
      gl.bindBuffer(gl.COPY_READ_BUFFER,old);
      return scratch[0];
    };
    try{
      const candidates=Array.from({length:a.state.count},(_,i)=>i)
        .filter(i=>!a.floor.includes(i)&&a.length(i)>0);
      const nearby=candidates.find(i=>candidates.includes(i+2)), remote=candidates.at(-1);
      if(!nearby || remote-nearby<100)throw Error('Upload probe found no separated coat vertices');
      const paw=(i)=>({indices:[i],weights:[1],pressure:.9,slide:[.6,-.7]});
      a.reset();a.lastFloor=null;a.floorState?.fill(0);
      a.update(0,[paw(remote)]);
      renderer.render(scene,camera);
      if(!buffer)throw Error('Probe buffer not captured');
      const first=read(remote);
      a.reset();a.lastFloor=null;a.floorState?.fill(0);
      a.update(0,[paw(nearby)]);
      renderer.render(scene,camera);
      const afterReset=read(remote), newValue=read(nearby), cpu=a.state.getX(nearby);
      // Two updates before the next actual draw: both changed roots must survive.
      uploads.length=0;
      a.update(50,[paw(nearby),paw(nearby+2)]);
      a.update(51,[paw(nearby),paw(nearby+2)]);
      renderer.render(scene,camera);
      const changed=[nearby,nearby+2].map(i=>({cpu:a.state.getX(i),gpu:read(i)}));
      const covering=uploads.filter(({offset,bytes})=>offset<=nearby*16&&offset+bytes>=(nearby+2)*16+4);
      return {first,afterReset,newValue,cpu,changed,merged:covering.length===1};
    }finally{gl.bufferSubData=sub;}
  };
  window.captureFinishArm=(t,round)=>{
    locked=true;
    const m=new Match();m.advanceTo(60000);
    if(!m.result){m.overtime();m.advanceTo(8000);}
    arena.reset();arena.rigs.forEach(r=>r.actor.visible=true);
    arena.coat.quality.sample=()=>{};arena.coat.quality.level=768;
    draw.call(arena,'finish',t,m,round);
    return arena.coat.actors.map(a=>{
      let minCorner=Infinity,minForearm=Infinity;
      for(let i=0;i<768*4;i++)minCorner=Math.min(minCorner,a.cardP.getZ(i));
      if(a.forearmSurface)for(const parts of a.forearmSurface.values())for(const [mesh,vertices] of parts){
        const skin=a.sampler(mesh);
        for(const i of vertices)minForearm=Math.min(minForearm,skin.z(i));
      }
      return {minCorner,minForearm:Number.isFinite(minForearm)?minForearm:null};
    });
  };
  let clip;
  window.checkSignalBoundary=()=>{
    const m=new Match(), samples=[];
    for(const extra of [false,true]){
      if(extra){m.advanceTo(30000);m.overtime();}
      for(const t of [0,419,420]){
        m.advanceTo(t);showBattle(m);
        const signal=document.getElementById('signal');
        samples.push(signal.hidden?'':signal.textContent);
      }
    }
    return samples;
  };
  window.fixtureContactPressure=(k)=>contactPressure(clip,k>>1,k%2);
  window.captureDuel=(kind,t,swap,light,continuous=false,heldOverride=null)=>{
    locked=true;
    if(arena.coat){arena.coat.quality.sample=()=>{};arena.coat.quality.level=light?256:768;}
    if(!continuous||t===0){arena.reset();clip=new Match();}
    const m=clip;
    const held=heldOverride??(swap?0:1);
    const commands=kind==='grip'?[{actor:swap?1:0,side:1-held,action:'regrip',t:0},{actor:swap?1:0,side:held,action:'push',t:0}]:
      [0,1].flatMap(actor=>[0,1].map(side=>({actor,side,action:'push',t:0})));
    const present=until=>{
      m.advanceTo(until,until?[]:commands);
      showBattle(m);
      draw.call(arena,'battle',until,m,0);
      placeBattleLabels();
    };
    if(continuous)present(t);
    else {
      for(let until=0;until<t;until+=20)present(until);
      present(t);
    }
    return {position:m.position,counters:m.counters,events:m.events,pawModes:m.paws.flatMap(pair=>pair.map(paw=>paw.mode)),contacts:arena.coat?[...arena.coat.contacting]:[],faces:arena.coat?[...arena.coat.active].map(([key,c])=>[key,c.face]):[],pressure:arena.coat?arena.coat.actors.map(a=>Math.max(...a.field.pressure)):[]};
  };
`},bundle:true,format:'esm',write:false})).outputFiles[0].text;
const serve=createServer(async(req,res)=>{
  const [variant,...rest]=new URL(req.url,'http://localhost').pathname.split('/').slice(1);
  const root=resolve('dist'), name=rest.join('/')||'index.html',file=resolve(root,name);
  if(!file.startsWith(root+sep))return res.writeHead(403).end();
  try{
    if(variant==='base'&&name.endsWith('/coat-layout.json'))return res.writeHead(404).end();
    const buf=name==='game.js'?script:await readFile(file);
    res.setHeader('Content-Type',{'.js':'text/javascript','.css':'text/css','.html':'text/html','.json':'application/json'}[extname(name)]??'application/octet-stream');
    res.end(buf);
  }catch{res.writeHead(404).end();}
});
await new Promise(r=>serve.listen(0,'127.0.0.1',r));
const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const errors=[];
const start=async(page,variant,expected=variant!=='base')=>{
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'&&/Shader Error|THREE.WebGLProgram/.test(m.text()))errors.push(m.text());});
  await page.goto('http://127.0.0.1:'+serve.address().port+'/'+variant+'/');
  await page.waitForFunction(()=>window.coatStats&&window.coatStats().trace.length>0);
  assert.equal((await page.evaluate(()=>coatStats())).active,expected);
};
const freezeBattle=async(page)=>{
  // Freeze on Home. Installing the clock while a battle frame is rendering
  // can use up the entire two-second window before pauseAt reaches the page.
  // The spare minute only advances Home, never the match or its quality timer.
  const time=new Date('2026-12-04T14:00:00Z');
  await page.clock.install({time:new Date(time.getTime()-60000)});
  await page.clock.pauseAt(time);
  await page.locator('#start').click();
  await page.getByRole('button',{name:'導入を飛ばす'}).click();
  await page.clock.runFor(32);
  await page.waitForSelector('#game[data-mode=battle]');
};
try{
  const mode=process.argv[2]??'play';
  if(mode==='play'){
    const context=await b.newContext({viewport:{width:700,height:402},hasTouch:true,locale:'ja-JP',recordVideo:{dir:dest,size:{width:700,height:402}}});
    const page=await context.newPage();
    await start(page,'full');
    await page.locator('#start').tap();
    await page.waitForSelector('#game[data-mode=battle]',{timeout:12000});
    await page.keyboard.down('q'); await page.keyboard.down('o');
    await page.waitForTimeout(500); await page.keyboard.up('q'); await page.keyboard.up('o');
    await page.waitForTimeout(1000); await page.keyboard.down('l'); await page.waitForTimeout(350); await page.keyboard.up('l');
    await page.waitForSelector('#game[data-mode=result]',{timeout:55000});
    await page.screenshot({path:dest+'/normal-result.png'});
    await page.getByRole('button',{name:'もう一戦'}).tap();
    await page.waitForSelector('#game[data-mode=intro]');
    await page.waitForFunction(()=>coatStats().trace.at(-1)?.mode==='intro');
    await page.waitForTimeout(400);
    await page.screenshot({path:dest+'/normal-rematch.png'});
    const stats=await page.evaluate(()=>coatStats());
    await writeFile(dest+'/normal-timing.json',JSON.stringify({revision,...stats},null,2));
    await context.close();
  }else if(mode==='frames'||mode==='angles'||mode==='angle-framing'){
    const rows=[];
    for(const variant of (mode==='angle-framing'?['full']:['base','fur','full'])){
      const page=await b.newPage({viewport:{width:700,height:402},locale:'ja-JP'});
      await start(page,variant);
      await freezeBattle(page);
      await page.addStyleTag({content:'#player,.contact,#signal,#status{visibility:hidden}'});
      for(const role of [0,1])for(let i=0;i<28;i++){
        const bounds=await page.evaluate(([i,r])=>captureAngle(i,r),[i,role]);
        assert.ok(bounds.pixels>bounds.width*bounds.height*.01,'empty angle '+JSON.stringify(bounds));
        if(i<18)assert.ok(bounds.margin>=2,'cropped full body '+JSON.stringify(bounds));
        rows.push({variant,...bounds});
        if(mode==='angle-framing')continue;
        await page.locator('#field').screenshot({path:dest+'/'+variant+'-actor'+role+'-angle-'+String(i+1).padStart(2,'0')+'.png'});
      }
      if(mode==='frames')for(const kind of ['clash','grip'])for(const swap of [false,true])for(const light of [false,true]){
        const log=[];
        for(const t of [0,80,440,500,840,1040]){
          log.push(await page.evaluate(([k,t,s,l])=>captureDuel(k,t,s,l),[kind,t,swap,light]));
          await page.locator('#field').screenshot({path:dest+'/'+[variant,kind,Number(swap),Number(light),t].join('-')+'.png'});
        }
        await writeFile(dest+'/'+[variant,kind,Number(swap),Number(light)].join('-')+'.json',JSON.stringify(log));
      }
      await page.close();
    }
    await writeFile(dest+'/angle-framing.json',JSON.stringify({revision,rows},null,2));
  }else if(mode==='clips'){
    const page=await b.newPage({viewport:{width:700,height:402},locale:'ja-JP'});
    await start(page,'full');
    await freezeBattle(page);
    await page.addStyleTag({content:'#player,.contact,#signal,#status{visibility:hidden}'});
    for(const kind of ['clash','grip']){
      await mkdir(dest+'/'+kind,{recursive:true});
      for(let i=0;i<60;i++){
        const t=Math.round(i*1000/30);
        await page.evaluate(([k,t])=>captureDuel(k,t,false,false,true),[kind,t]);
        await page.screenshot({path:dest+'/'+kind+'/'+String(i).padStart(3,'0')+'.png'});
      }
    }
    await page.close();
  }else if(mode==='verify'){
    const rows=[];
    for(const [width,height] of [[402,700],[700,402]]){
      const page=await b.newPage({viewport:{width,height},hasTouch:true,locale:'ja-JP'});
      await start(page,'full');
      await freezeBattle(page);
      for(const [kind,mirror,light] of [['grip',false,false],['grip',true,true],['clash',false,true]]){
        const log=[],visible=[];
        for(let t=0;t<=1100;t+=50){
          log.push(await page.evaluate(([kind,t,mirror,light])=>captureDuel(kind,t,mirror,light,true),[kind,t,mirror,light]));
          if(kind==='grip'&&(t===450||t===1100))visible.push(await page.evaluate(()=>measureEffortCue()));
        }
        const role=mirror?1:0;
        assert.ok(log.some(row=>row.pressure.some(p=>p>.15)), 'played but no render pressure');
        if(kind==='grip'){
          assert.ok(log[2].contacts.includes(role*2+(mirror?0:1)), 'other hand lost grip');
          assert.ok(!log[2].contacts.includes(role*2+(mirror?1:0)), 'released hand still held');
          assert.ok(visible[0].visible>=12, 'forearm load not visible in normal camera: '+JSON.stringify(visible[0]));
          assert.ok(visible[1].visible<visible[0].visible*.25,'forearm highlight did not release');
          assert.equal(visible[0].load[role][mirror?1:0],0,'regrip arm is falsely loaded');
        }else assert.ok(log.some(row=>row.events.filter(e=>e.type==='clash').length===2));
        rows.push({kind,mirror,light,width,height,visible,log});
      }
      await page.screenshot({path:dest+'/combined-'+width+'.png'});
      await page.close();
    }
    await writeFile(dest+'/combined.json',JSON.stringify({revision,rows},null,2));
  }else if(mode==='g2-proof-preflight'){
    const rows=[];
    for(const [width,height] of [[402,700],[700,402]]){
      const page=await b.newPage({viewport:{width,height},hasTouch:true,locale:'ja-JP'});
      await start(page,'full');await freezeBattle(page);
      for(const [name,kind,swap] of [['A-right-holds','grip',false],['B-right-holds','grip',true],['mutual-press','clash',false]]){
        const samples=await page.evaluate(([kind,swap])=>{
          const samples=[];
          for(let ms=0;ms<=1800;ms+=40){
            const {events,contacts,pawModes}=captureDuel(kind,ms,swap,false,true,1);
            const palms=['A-left','A-right','B-left','B-right'].map((palm,i)=>
              ({palm,mode:pawModes[i],tracked:contacts.includes(i),load:fixtureContactPressure(i)}));
            samples.push({ms,events:events.map(e=>({...e})),palms});
          }
          return samples;
        },[kind,swap]);
        if(kind==='grip'){
          const key=swap?2:0;
          assert.ok(samples.some(s=>s.palms[key].mode==='regrip'&&!s.palms[key].tracked&&
            s.palms[key+1].tracked&&s.palms[key+1].load>0),
          'right must hold pressure while the same animal regrips left: '+name);
        }else{
          assert.ok(samples.some(s=>s.palms.slice(0,2).some(p=>p.load>0)&&s.palms.slice(2).some(p=>p.load>0)),
            'both animals must press in at least one shared sample');
          assert.ok(samples.some(s=>s.events.filter(e=>e.type==='clash').length===2),
            'mutual push fixture does not reach both lanes');
        }
        rows.push({width,height,name,normalSpeed:false,visualConfirmed:false,samples});
      }
      await page.close();
    }
    await writeFile(dest+'/g2-proof-preflight.json',JSON.stringify({revision,scope:'sampled input/contacts only; not readiness footage',rows},null,2));
  }else if(mode==='trusted-touch'){
    const rows=[];
    for(const [width,height] of [[402,700],[700,402]]){
      const page=await b.newPage({viewport:{width,height},hasTouch:true,locale:'ja-JP'});
      const time=new Date('2026-12-04T14:00:00Z');
      await page.clock.install({time});
      await start(page,'framing-overtime',true);
      await page.clock.pauseAt(new Date(await page.evaluate(()=>Date.now()+200)));
      await page.locator('#start').tap({force:true});
      await page.getByRole('button',{name:'導入を飛ばす'}).tap({force:true});
      await page.clock.runFor(48);
      await page.waitForSelector('#game[data-mode=battle]');
      const cdp=await page.context().newCDPSession(page);
      await page.evaluate(()=>{
        window.touchAudit=[];
        for(const type of ['pointerdown','pointerup','pointercancel'])
          window.addEventListener(type,e=>touchAudit.push({type:e.type,id:e.pointerId,pointerType:e.pointerType,
            trusted:e.isTrusted,button:e.target.dataset.side??null}),true);
      });
      const state=()=>page.locator('.paw').evaluateAll(xs=>xs.map(x=>x.dataset.state));
      const mode=()=>page.locator('#game').getAttribute('data-mode');
      const clock=()=>page.locator('#time').innerText();
      const points=async(start)=>await page.locator('#pads [data-action=guard]').evaluateAll((xs,id)=>
        xs.map((x,i)=>{const r=x.getBoundingClientRect();return {id:id+i,x:r.x+r.width/2,y:r.y+r.height/2,radiusX:2,radiusY:2};}),start);
      const send=(type,touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
      await send('touchStart',await points(11));
      await page.clock.runFor(48);
      assert.deepEqual(await state(),['guard','guard']);
      await send('touchCancel',[]);
      await page.clock.runFor(32);
      assert.equal(await mode(),'paused');
      const firstClock=await clock();
      await page.clock.fastForward(1250);
      assert.equal(await clock(),firstClock);
      const first=await points(21);
      await send('touchStart',[first[0]]);
      assert.equal(await mode(),'paused');
      await send('touchStart',first);
      await page.clock.runFor(32);
      assert.equal(await mode(),'battle');
      assert.deepEqual(await state(),['guard','guard']);
      // Change aspect ratio while both pointers are still physically down; late
      // releases belong to the cancelled input, not to the resumed match.
      await page.setViewportSize({width:height,height:width});
      await page.clock.runFor(40);
      assert.equal(await mode(),'paused');
      const rotatedClock=await clock();
      await send('touchEnd',[]);
      await page.clock.runFor(40);
      assert.equal(await mode(),'paused');
      assert.equal(await clock(),rotatedClock);
      await send('touchStart',await points(31));
      await page.clock.runFor(32);
      assert.equal(await mode(),'battle');
      await send('touchEnd',[]);
      await page.clock.runFor(48);
      assert.deepEqual(await state(),['recover','recover']);
      const events=await page.evaluate(()=>touchAudit);
      assert.equal(events.filter(e=>e.type==='pointerdown').length,6);
      assert.ok(events.some(e=>e.type==='pointercancel'));
      assert.ok(events.every(e=>e.trusted&&e.pointerType==='touch'));
      rows.push({initialViewport:[width,height],rotatedViewport:[height,width],firstClock,rotatedClock,events,terminal:await state()});
      await page.close();
    }
    await writeFile(dest+'/trusted-touch.json',JSON.stringify({revision,scope:'local Chromium touch input; not physical iPhone evidence',rows},null,2));
  }else if(mode==='contact-attribution'){
    const rows=[],controls=[];
    for(const [width,height] of [[402,700],[700,402]]){
      const page=await b.newPage({viewport:{width,height},hasTouch:true,locale:'ja-JP'});
      await start(page,'full');await freezeBattle(page);
      await page.evaluate(()=>{countFrozenDraws();enableCoatAttribution();});
      await page.clock.runFor(64);
      assert.equal(await page.evaluate(()=>frozenDraws()),0,'application frame entered the pressure fixture');
      for(const light of [false,true]){
        const response=await page.evaluate(light=>{
          captureDuel('grip',0,false,light,true,0);
          return measureActualCoat(0,true);
        },light);
        assert.ok(response.strong>0&&response.control.peak===0,'Readback positive control not detected');
        controls.push({width,height,light,synthetic:true,...response});
      }
      for(const kind of ['grip','dual'])for(const key of (kind==='grip'?[0,1,2,3]:[0]))for(const light of [false,true]){
        for(let t=0;t<=1000;t+=50){
          const data=await page.evaluate(([key,t,kind,light])=>{
            const pose=captureDuel(kind,t,key>=2,light,true,key%2);
            if(![0,450,650].includes(t))return null;
            const samples=(kind==='dual'?[0,1,2,3]:(t===450?[key,key^1]:[key])).map(k=>
              ({key:k,pressure:fixtureContactPressure(k),actual:measureActualCoat(k)}));
            return {pose,samples};
          },[key,t,kind,light]);
          if(data)rows.push({width,height,kind,key,t,light,...data});
        }
      }
      await page.close();
    }
    await writeFile(dest+'/contact-attribution.json',JSON.stringify({revision,diagnosticOnly:true,controls,rows},null,2));
    assert.equal(rows.length,60);
    for(const width of [402,700])for(const light of [false,true]){
      const checks=rows.filter(r=>r.width===width&&r.light===light);
      assert.ok(checks.some(r=>r.samples.some(s=>s.actual.changedVertices>0)), 'No measured changes to receiving-coat vertices');
      assert.ok(checks.some(r=>r.samples.some(s=>s.actual.changedVertices===0&&s.actual.changed===0&&s.actual.silhouette===0)),'No zero-pressure control');
    }
  }else if(mode==='contact-depth'){
    const rows=[];
    for(const [width,height] of [[402,700],[700,402]]){
      const page=await b.newPage({viewport:{width,height},hasTouch:true,locale:'ja-JP'});
      await start(page,'full');await freezeBattle(page);
      assert.deepEqual(await page.evaluate(()=>checkSignalBoundary()),
        ['開始！','開始！','','延長戦','延長戦','']);
      for(let key=0;key<4;key++){
        for(let t=0;t<=1150;t+=50){
          const data=await page.evaluate(([key,t])=>{
            captureDuel('grip',t,key>=2,false,true,key%2);
            if(![400,450,500,950,1100].includes(t))return null;
            const text=id=>document.getElementById(id).textContent;
            const ui={signal:!document.getElementById('signal').hidden,time:text('time'),steps:text('steps'),
              cues:[text('cue0'),text('cue1')],buttons:Array.from(document.querySelectorAll('.paw'),b=>b.dataset.state)};
            return {ui,effort:measureEffortCue(),depth:measurePalmDepth(key,t===450),released:t===450?measurePalmDepth(key^1):null};
          },[key,t]);
          if(data)rows.push({width,height,key,t,...data});
          if(t===450||t===1100)await page.screenshot({path:dest+'/actual-'+width+'-paw'+key+'-'+t+'.png'});
        }
      }
      await page.close();
    }
    await writeFile(dest+'/contact-depth.json',JSON.stringify({revision,rows},null,2));
    assert.equal(rows.length,40);
    for(const {key,t,ui,depth,released} of rows){
      assert.equal(ui.signal,t<420);
      assert.equal(ui.time,t>=1000?'0:29':'0:30');
      assert.equal(ui.steps,t<620?'0':key<2?'+0.5':'-0.5');
      if(t===450){
        const expected=[['↑','↺'],['↺','↑'],['','!'],['!','']][key];
        assert.deepEqual(ui.cues,expected);
        assert.deepEqual(ui.buttons,key===0?['push','regrip']:key===1?['regrip','push']:['free','free']);
        assert.ok(depth.active&&depth.pressure>.75);
        assert.ok(depth.sightline.length>0);
        for(const [i,hit] of depth.sightline.entries()){
          assert.ok(hit.role===0||hit.role===1);
          assert.ok(hit.weight>0&&hit.weight<=1.00001&&hit.bone.length>0);
          assert.ok(Number.isFinite(hit.offset)&&hit.offset>=0);
          if(i>0)assert.ok(hit.offset<=depth.sightline[i-1].offset);
        }
      }
      if(t===1100)assert.deepEqual(ui.cues,['','']);
      for(const mask of [depth.palm,depth.patch,released?.palm].filter(Boolean)){
        assert.equal(mask.underCues,0,'cue covers visible geometry '+JSON.stringify({key,t,mask}));
        if(t===450&&mask!==released.palm){
          assert.equal(mask.visible+Object.values(mask.hiddenBy).reduce((a,b)=>a+b,0),mask.frontPotential);
          assert.equal(mask.hiddenBy.unexplained,0);
        }
      }
    }
    for(const key of [0,1,2,3]){
      const pair=rows.filter(r=>r.t===450&&r.key===key);
      // Camera scale changes, the underlying pose and line of sight don't.
      assert.equal(pair.length,2);
      assert.deepEqual(pair[0].depth.sightline,pair[1].depth.sightline);
    }
    const release=rows.filter(r=>r.t===450);
    assert.equal(release.length,8);
    for(const {width,key,released} of release){
      assert.equal(released?.active,false,'released wrist unexpectedly registered contact');
      // Renderer regression control on the reference regrip fixtures, not a
      // substitute for identifying the action in a normal-speed video.
      assert.ok(released.palm.visible>=40,`released paw is hidden: ${width}/${key}/${released.palm.visible}`);
    }
    assert.ok(rows.every(r=>r.depth.palm.potential>0),'palm ID pass missing geometry');
    for(const {depth} of rows)for(const mask of [depth.palm,depth.patch].filter(Boolean)){
      const {visible,potential,frontPotential,eitherWithDepth}=mask;
      assert.ok([visible,potential,frontPotential,eitherWithDepth].every(Number.isSafeInteger));
      assert.ok(0<=visible&&visible<=frontPotential&&frontPotential<=potential,JSON.stringify(mask));
      assert.ok(visible<=eitherWithDepth&&eitherWithDepth<=potential,JSON.stringify(mask));
    }
    const hold=rows.filter(r=>r.t===450);
    for(const width of [402,700]){
      const trials=hold.filter(r=>r.width===width);
      assert.equal(trials.length,4);
      assert.ok(trials.some(r=>r.depth.palm.visible>0&&r.depth.patch?.visible>0),'no visible near-palm control');
    }
  }else if(mode==='upload'){
    const rows=[];
    for(const [width,height] of [[402,700],[700,402]]){
      const page=await b.newPage({viewport:{width,height},hasTouch:true,locale:'ja-JP'});
      await start(page,'full');await freezeBattle(page);
      rows.push({width,height,...await page.evaluate(()=>checkCoatUpload())});
      await page.close();
    }
    await writeFile(dest+'/coat-upload.json',JSON.stringify({revision,rows},null,2));
    for(const r of rows){
      assert.ok(r.first>0,'probe did not draw old pressure');
      assert.equal(r.afterReset,0,'old pressure remained in the actual WebGL buffer after reset');
      assert.equal(r.newValue,r.cpu);
      assert.ok(r.cpu>0 && r.merged && r.changed.every(({cpu,gpu})=>cpu>0&&cpu===gpu),
        'adjacent updates not merged or not applied: '+JSON.stringify(r));
    }
  }else if(mode==='finish-arm'){
    const rows=[];
    for(const [width,height,round] of [[402,700,0],[700,402,1]]){
      const page=await b.newPage({viewport:{width,height},hasTouch:true,locale:'ja-JP'});
      await start(page,'full');await freezeBattle(page);
      for(const t of [2107,2618]){
        const data=await page.evaluate(([t,round])=>captureFinishArm(t,round),[t,round]);
        rows.push({width,height,round,t,actors:data});
        await page.locator('#field').screenshot({path:dest+'/arm-'+width+'-'+t+'.png'});
      }
      await page.close();
    }
    await writeFile(dest+'/finish-arm.json',JSON.stringify({revision,rows},null,2));
    for(const row of rows)assert.ok(row.actors.every(a=>a.minCorner>=-1e-4&&a.minForearm!==null&&a.minForearm>=-.026),JSON.stringify(row));
  }else if(mode==='floor'){
    const rows=[];
    for(const [width,height] of [[402,700],[700,402]]){
      const page=await b.newPage({viewport:{width,height},hasTouch:true,locale:'ja-JP'});
      await start(page,'full');await freezeBattle(page);
      const data=await page.evaluate(()=>captureGroundFinish());
      assert.equal(data.quality,768);
      assert.ok(data.rows.every(r=>r.samples>600&&r.min>=-1e-4),'tip plane crossing: '+JSON.stringify(data));
      const {png,...frame}=await page.evaluate(()=>groundFramePng());
      const compressed=Buffer.from(png,'base64');
      assert.ok(compressed.length>1000 && compressed.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])));
      await writeFile(dest+'/ground-finish-'+width+'.png',compressed);
      rows.push({width,height,...data,frame});await page.close();
    }
    await writeFile(dest+'/ground-finish.json',JSON.stringify({revision,rows},null,2));
  }else if(mode==='restore'){
    const page=await b.newPage({viewport:{width:402,height:700},hasTouch:true,locale:'ja-JP'});
    await start(page,'full');
    await page.locator('#start').tap();
    await page.getByRole('button',{name:'導入を飛ばす'}).tap();
    await page.waitForSelector('#game[data-mode=battle]');
    const timed=await page.evaluate(()=>{
      const gl=document.querySelector('#animals').getContext('webgl2');
      const ext=gl?.getExtension('WEBGL_lose_context');
      if(!ext)return false;
      document.querySelector('#animals').addEventListener('webglcontextlost',()=>setTimeout(()=>ext.restoreContext(),250),{once:true});
      ext.loseContext();return true;
    });
    assert.ok(timed);
    await page.waitForSelector('#game[data-mode=paused]');
    await page.waitForTimeout(550);
    await page.setViewportSize({width:700,height:402});
    await page.getByRole('button',{name:'再開',exact:true}).tap();
    await page.waitForSelector('#game[data-mode=battle]');
    assert.equal((await page.evaluate(()=>coatStats())).active,true);
    await page.screenshot({path:dest+'/context-restored-landscape.png'});
    await page.close();
  }else if(mode==='paused-render'){
    const rows=[];
    for(const [width,height] of [[402,700],[700,402]]){
      const page=await b.newPage({viewport:{width,height},hasTouch:true,locale:'ja-JP'});
      await start(page,'full');await page.evaluate(()=>countFrozenDraws());
      await page.locator('#start').tap();
      await page.getByRole('button',{name:'導入を飛ばす'}).tap();
      await page.waitForSelector('#game[data-mode=battle]');
      await page.getByRole('button',{name:/一時停止/}).tap();
      await page.waitForSelector('#game[data-mode=paused]');
      const settle=async()=>{
        await page.waitForTimeout(180);return page.evaluate(()=>frozenDraws());
      };
      await page.waitForFunction(()=>coatStats().trace.at(-1)?.mode==='paused');
      const stable=await page.locator('#animals').screenshot();
      const first=await page.evaluate(()=>frozenDraws());
      await page.waitForTimeout(420);
      const repeat=await page.evaluate(()=>frozenDraws());
      assert.equal(repeat,first,'unchanged paused scene kept drawing WebGL');
      assert.ok((await page.locator('#animals').screenshot()).equals(stable),'frozen canvas changed before rotation');
      await page.setViewportSize({width:height,height:width});
      await page.waitForFunction(n=>frozenDraws()>n,repeat);
      const reframe=await settle();
      assert.equal(reframe-repeat,1,'frozen scene did not update exactly once on rotation');
      await page.evaluate(async()=>{
        const c=document.querySelector('#animals'), e=c.getContext('webgl2').getExtension('WEBGL_lose_context');
        if(!e)throw Error('context loss test needs WebGL_lose_context');
        await new Promise(resolve=>{
          c.addEventListener('webglcontextlost',resolve,{once:true});e.loseContext();
        });
        await new Promise((resolve,reject)=>{
          const timeout=setTimeout(()=>reject(Error('no context restoration in paused-draw test')),6000);
          c.addEventListener('webglcontextrestored',()=>{clearTimeout(timeout);resolve();},{once:true});
          setTimeout(()=>e.restoreContext(),250);
        });
      });
      await page.waitForFunction(n=>frozenDraws()>n,reframe);
      const redraw=await settle();
      assert.equal(redraw-reframe,1,'lost context must redraw the frozen scene');
      await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
      await page.waitForFunction(n=>frozenDraws()>n,redraw);
      const visible=await settle();
      assert.equal(visible-redraw,1,'return from another tab needs a fresh frozen frame');
      await page.getByRole('button',{name:'再開',exact:true}).tap();
      await page.waitForSelector('#game[data-mode=battle]');
      const resumed=await settle();
      assert.ok(resumed>visible,'resuming play must start the animation again');
      rows.push({width,height,repeat:repeat-first,reframe:reframe-repeat,restored:redraw-reframe,foreground:visible-redraw,resumed:resumed-visible});
      await page.screenshot({path:dest+'/paused-render-'+width+'.png'});
      await page.close();
    }
    await writeFile(dest+'/paused-render.json',JSON.stringify({revision,rows},null,2));
  }else if(mode==='start-restore'){
    const rows=[];
    for(const [width,height] of [[402,700],[700,402]])for(const cancelled of [false,true]){
      const page=await b.newPage({viewport:{width,height},hasTouch:true,locale:'ja-JP'});
      await start(page,'full');
      await page.evaluate(async()=>{
        const c=document.querySelector('#animals'), gl=c.getContext('webgl2');
        const ext=gl?.getExtension('WEBGL_lose_context');
        if(!ext)throw Error('WEBGL_lose_context unavailable');
        window.finishStartRestore=()=>new Promise((ok,reject)=>{
          const timeout=setTimeout(()=>reject(Error('no WebGL restore event')),6000);
          c.addEventListener('webglcontextrestored',()=>{clearTimeout(timeout);ok();},{once:true});
          ext.restoreContext();
        });
        await new Promise(ok=>{
          c.addEventListener('webglcontextlost',ok,{once:true});
          ext.loseContext();
        });
      });
      await page.locator('#start').dispatchEvent('click');
      const pre=await page.evaluate(async()=>{
        await new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)));
        return document.querySelector('#game').dataset.mode;
      });
      assert.equal(pre,'loading','a recoverable graphics loss became an error before restore');
      if(cancelled)await page.getByRole('button',{name:'ホーム',exact:true}).dispatchEvent('click');
      await page.evaluate(()=>finishStartRestore());
      const expected=cancelled?'home':'intro';
      await page.waitForSelector('#game[data-mode='+expected+']');
      if(cancelled){
        // The original start must stay cancelled after context restoration.
        // The same screen can accept a new start normally.
        await page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))));
        assert.equal(await page.locator('#game').getAttribute('data-mode'),'home');
        await page.locator('#start').dispatchEvent('click');
      }
      await page.waitForSelector('#game[data-mode=intro]');
      await page.getByRole('button',{name:'導入を飛ばす'}).dispatchEvent('click');
      await page.waitForSelector('#game[data-mode=battle]');
      assert.equal((await page.evaluate(()=>coatStats())).active,true);
      assert.ok(await page.evaluate(()=>!document.querySelector('#animals').getContext('webgl2').isContextLost()));
      rows.push({width,height,cancelled,pre,expected,end:'battle'});
      await page.screenshot({path:dest+'/start-restored-'+width+'-'+(+cancelled)+'.png'});
      await page.close();
    }
    await writeFile(dest+'/start-restore.json',JSON.stringify({revision,rows},null,2));
  }else if(mode==='guard-restore'){
    const rows=[];
    for(const [width,height,cause] of [[402,700,'context'],[700,402,'context'],[402,700,'hidden'],[700,402,'hidden']]){
      const page=await b.newPage({viewport:{width,height},hasTouch:true,locale:'ja-JP'});
      await start(page,'full');
      // Install and freeze before the round origin is read. Freezing after
      // Start leaks browser/driver delays into a timed two-guard fixture.
      const fixtureClock=new Date('2026-12-04T14:00:00Z');
      await page.clock.install({time:fixtureClock});
      await page.clock.pauseAt(new Date(fixtureClock.valueOf()+2000));
      await page.locator('#start').dispatchEvent('click');
      await page.getByRole('button',{name:'導入を飛ばす'}).dispatchEvent('click');
      await page.waitForSelector('#game[data-mode=battle]');
      const gameMode=()=>page.locator('#game').getAttribute('data-mode');
      const guards=page.locator('#pads button[data-action=guard]');
      const pressed=()=>guards.evaluateAll(bs=>bs.map(b=>b.getAttribute('aria-pressed')==='true'));
      const pointer=(type,id,side)=>guards.nth(side).dispatchEvent(type,{pointerId:id,button:0,pointerType:'touch'}, {timeout:2000});
      await page.clock.fastForward(120);
      await pointer('pointerdown',11,0);
      await pointer('pointerdown',12,1);
      await page.clock.runFor(80);
      assert.deepEqual(await pressed(),[true,true]);
      if(cause==='context'){
        await page.evaluate(async()=>{
          const canvas=document.querySelector('#animals'),ext=canvas.getContext('webgl2').getExtension('WEBGL_lose_context');
          if(!ext)throw Error('WEBGL_lose_context unavailable');
          window.restoreGuardGL=()=>new Promise(resolve=>{
            canvas.addEventListener('webglcontextrestored',()=>resolve(),{once:true});ext.restoreContext();
          });
          await new Promise(resolve=>{
            canvas.addEventListener('webglcontextlost',()=>resolve(),{once:true});ext.loseContext();
          });
        });
      }else await page.evaluate(()=>{
        Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});
        document.dispatchEvent(new Event('visibilitychange'));
      });
      assert.equal(await gameMode(),'paused');
      assert.deepEqual(await pressed(),[false,false]);
      const clock=await page.locator('#time').innerText();
      await pointer('pointerdown',13,0);
      await page.keyboard.down('l');
      await page.clock.fastForward(12000);
      const during=await pressed();
      assert.equal(await gameMode(),'paused');
      assert.equal(await page.locator('#time').innerText(),clock);
      if(cause==='context')await page.evaluate(()=>restoreGuardGL());
      else await page.evaluate(()=>{
        delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));
      });
      // Contacts begun while rendering was suspended do not count as a new hold.
      // Cancellation of an ignored input after recovery must not clear a valid hold.
      await pointer('pointerdown',16,1);
      const first=await pressed();
      await pointer('pointercancel',13,0);
      assert.equal(await gameMode(),'paused');
      await pointer('pointerdown',15,0);
      const resumed=await gameMode();
      await page.keyboard.up('l');
      await pointer('pointerup',15,0);
      await page.clock.runFor(32);
      const released=await pressed();
      rows.push({width,height,cause,clock,during,first,resumed,released});
      await writeFile(dest+'/guard-restore.json',JSON.stringify({revision,rows},null,2));
      assert.deepEqual(during,[false,false],JSON.stringify(rows.at(-1)));
      assert.deepEqual(first,[false,true],JSON.stringify(rows.at(-1)));
      assert.equal(resumed,'battle',JSON.stringify(rows.at(-1)));
      assert.deepEqual(released,[false,true],JSON.stringify(rows.at(-1)));
      await page.close();
    }
  }else if(mode==='result-framing'){
    const frames=[];
    for(const [width,height] of [[402,700],[700,402],[852,393]]){
      const page=await b.newPage({viewport:{width,height},locale:'ja-JP',hasTouch:true});
      const forceOvertime=width===852;
      await start(page,forceOvertime?'framing-overtime':'full');
      const time=new Date('2026-12-04T14:00:00Z');await page.clock.install({time});await page.clock.pauseAt(new Date(time.valueOf()+2000));
      await page.locator('#start').dispatchEvent('click');
      await page.getByRole('button',{name:'導入を飛ばす'}).dispatchEvent('click');
      const getMode=()=>page.locator('#game').getAttribute('data-mode');
      assert.equal(await getMode(),'battle');
      // fastForward fires a pending animation frame once. It does not
      // traverse the app's intermediate regroup or overtime state for us.
      // Begin near the deadline, then keep sampling bounded time steps
      // until the real end is observed, including a possible overtime.
      await page.clock.fastForward(29500);
      const transitions=[];
      for(let elapsed=29500;elapsed<43500;elapsed+=250){
        const current=await getMode();
        if(transitions.at(-1)?.mode!==current)transitions.push({elapsed,mode:current});
        if(current==='finish')break;
        assert.ok(['battle','regroup'].includes(current),JSON.stringify(transitions));
        await page.clock.fastForward(250);
      }
      assert.equal(await getMode(),'finish',JSON.stringify(transitions));
      if(forceOvertime)assert.deepEqual(transitions.map(r=>r.mode),['battle','regroup','battle','finish']);
      for(const mode of ['finish','result']){
        if(mode==='result'){
          for(let i=0;i<12&&await getMode()==='finish';i++)await page.clock.fastForward(250);
          assert.equal(await getMode(),'result',JSON.stringify(transitions));
        }
        for(const winner of [0,1,null])for(const t of (mode==='finish'?[250,1000,1700,2100]:[2160,2480,3130])){
          const r=await page.evaluate(([mode,t,winner])=>sceneFraming(mode,0,t,winner),[mode,t,winner]);
          frames.push({width,height,mode,t,winner,transitions,...r});
          if(winner===1&&t===(mode==='finish'?1700:2480))await page.screenshot({path:dest+'/'+mode+'-'+width+'.png'});
        }
      }
      await page.close();
    }
    await writeFile(dest+'/result-framing.json',JSON.stringify({revision,frames},null,2));
    for(const f of frames)for(const r of f.rows)
      assert.ok(r.min[1]>=2&&r.min[0]>=2&&r.max[1]<=f.canvas[1]-2&&r.max[0]<=f.canvas[0]-2,
        'actor is cropped: '+JSON.stringify(f));
  }else if(mode==='pause-framing'){
    const rows=[];
    for(const [width,height] of [[700,402],[852,393]]){
      const page=await b.newPage({viewport:{width,height},locale:'ja-JP',hasTouch:true});
      await start(page,'full');
      const time=new Date('2026-12-04T14:00:00Z');
      await page.clock.install({time});await page.clock.pauseAt(new Date(time.valueOf()+2000));
      const frame=()=>page.locator('#field').evaluate(o=>{const {x,y,width,height}=o.getBoundingClientRect();return [x,y,width,height];});
      await page.locator('#start').dispatchEvent('click');
      await page.getByRole('button',{name:'導入を飛ばす'}).dispatchEvent('click');
      await page.clock.fastForward(50);
      const before=await frame();
      await page.locator('#pause').dispatchEvent('click');
      assert.equal(await page.locator('#game').getAttribute('data-mode'),'paused');
      assert.equal(await page.locator('#pads').isVisible(),false);
      const pause=await frame();
      const reach=await page.locator('#options button').evaluateAll(buttons=>buttons.map(b=>{
        const r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      }));
      await page.screenshot({path:dest+'/pause-framing-'+width+'.png'});
      await page.getByRole('button',{name:'再開',exact:true}).dispatchEvent('click');await page.clock.fastForward(60);
      const resume=await frame();
      await page.keyboard.down('a');
      await page.clock.fastForward(80);
      await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
      assert.equal(await page.locator('#game').getAttribute('data-mode'),'paused');
      assert.equal(await page.locator('#pads').isVisible(),true);
      const guarding=await frame();
      const guardReach=await page.locator('#options button,#pads button:not([disabled])').evaluateAll(buttons=>buttons.map(b=>{
        const r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      }));
      rows.push({width,height,before,pause,resume,guarding,reach,guardReach});
      await page.close();
    }
    await writeFile(dest+'/pause-framing.json',JSON.stringify({revision,rows},null,2));
    for(const r of rows){
      assert.deepEqual(r.pause,r.before,'pause reframed a live match: '+JSON.stringify(r));
      assert.deepEqual(r.resume,r.before);
      assert.deepEqual(r.reach,[true,true]);
      assert.deepEqual(r.guarding,r.before);
      assert.deepEqual(r.guardReach,[true,true]);
    }
  }else if(mode==='opening-framing'){
    const frames=[];
    for(const [width,height] of [[402,700],[700,402],[852,393]]){
      const page=await b.newPage({viewport:{width,height},locale:'ja-JP',hasTouch:true});
      await start(page,'full');
      for(const [mode,rounds,times] of [['home',[0],[100,451,1100,1830,2370]],['intro',[0,1,2,3],[100,900,1900,2450,2960]]]){
        if(mode==='intro'){
          await page.locator('#start').dispatchEvent('click');
          await page.waitForSelector('#game[data-mode=intro]');
        }
        for(const round of rounds)for(const t of times){
          const r=await page.evaluate(([mode,round,t])=>sceneFraming(mode,round,t),[mode,round,t]);
          frames.push({width,height,mode,round,t,...r});
          if(round===0&&t===100)await page.screenshot({path:dest+'/'+mode+'-'+width+'.png'});
        }
      }
      await page.close();
    }
    await writeFile(dest+'/opening-framing.json',JSON.stringify({revision,frames},null,2));
    for(const f of frames)for(const r of f.rows)
      assert.ok(r.min[1]>=2&&r.min[0]>=2&&r.max[1]<=f.canvas[1]-2&&r.max[0]<=f.canvas[0]-2,
        'actor is cropped: '+JSON.stringify(f));
  }else if(mode==='quality-rematch'){
    const rows=[];
    for(const [width,height] of [[402,700],[700,402]]){
      const page=await b.newPage({viewport:{width,height},hasTouch:true,locale:'ja-JP'});
      await start(page,'full');
      const time=new Date('2026-12-04T14:00:00Z');
      await page.clock.install({time});
      await page.clock.pauseAt(new Date(time.valueOf()+2000));
      await page.locator('#start').dispatchEvent('click');
      await page.getByRole('button',{name:'導入を飛ばす'}).dispatchEvent('click');
      await page.clock.fastForward(60);
      const reduced=await page.evaluate(()=>coatQualityProbe());
      await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
      assert.equal(await page.locator('#game').getAttribute('data-mode'),'paused');
      const paused=await page.evaluate(()=>coatStats().level);
      await page.getByRole('button',{name:'再開',exact:true}).dispatchEvent('click');
      await page.clock.fastForward(80);
      const resumed=await page.evaluate(()=>coatStats().level);
      await page.clock.fastForward(31000);
      await page.clock.fastForward(2400);
      assert.equal(await page.locator('#game').getAttribute('data-mode'),'result');
      await page.getByRole('button',{name:'もう一戦',exact:true}).dispatchEvent('click');
      await page.waitForSelector('#game[data-mode=intro]');
      await page.clock.fastForward(300);
      const rematch=await page.evaluate(()=>coatStats().level);
      const rendered=await page.evaluate(()=>coatDrawnCards());
      const transition=await page.evaluate(()=>coatTransitionProbe());
      assert.deepEqual(transition[0].budgets,[768,768]);
      assert.deepEqual(transition.at(-1).budgets,[256,256]);
      assert.ok(transition.slice(1,-1).some(r=>r.pressure.some(v=>v>0)&&r.budgets[0]>256&&r.budgets[0]<768));
      for(let i=1;i<transition.length;i++){
        const a=transition[i-1], b=transition[i];
        assert.equal(b.budgets[0],b.budgets[1]);
        assert.ok(a.budgets[0]-b.budgets[0]>=0&&a.budgets[0]-b.budgets[0]<=75);
        if(b.mode==='paused')assert.deepEqual([a.budgets,a.pressure,a.contacts],[b.budgets,b.pressure,b.contacts]);
      }
      rows.push({width,height,reduced,paused,resumed,rematch,rendered,transition});
      await page.screenshot({path:dest+'/quality-rematch-'+width+'.png'});
      await page.close();
    }
    await writeFile(dest+'/quality-rematch.json',JSON.stringify({revision,rows},null,2));
    for(const r of rows)assert.deepEqual([r.reduced,r.paused,r.resumed,r.rematch,r.rendered],[0,0,0,768,[768,768]],JSON.stringify(r));
  }else if(mode==='finish-restore'){
    const cases=[];
    for(const [width,height,overlap] of [[402,700,false],[700,402,true]]){
      const page=await b.newPage({viewport:{width,height},hasTouch:true,locale:'ja-JP'});
      const time=new Date('2026-12-04T14:00:00Z');
      await start(page,'full');
      await page.clock.install({time});
      await page.clock.pauseAt(new Date(time.valueOf()+2000));
      await page.locator('#start').dispatchEvent('click');
      await page.getByRole('button',{name:'導入を飛ばす'}).dispatchEvent('click');
      await page.clock.fastForward(31000);
      assert.equal(await page.locator('#game').getAttribute('data-mode'),'finish');
      await page.clock.fastForward(420);
      await page.evaluate(async()=>{
        const canvas=document.querySelector('#animals'),ext=canvas.getContext('webgl2').getExtension('WEBGL_lose_context');
        if(!ext)throw Error('WEBGL_lose_context unavailable');
        window.restoreFinishGL=()=>new Promise(resolve=>{
          canvas.addEventListener('webglcontextrestored',()=>resolve(),{once:true});ext.restoreContext();
        });
        await new Promise(resolve=>{
          canvas.addEventListener('webglcontextlost',()=>resolve(),{once:true});ext.loseContext();
        });
      });
      if(overlap){
        await page.clock.fastForward(1000);
        await page.evaluate(()=>{
          Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});
          document.dispatchEvent(new Event('visibilitychange'));
        });
      }
      await page.clock.fastForward(5000);
      await page.evaluate(()=>restoreFinishGL());
      if(overlap){
        await page.clock.fastForward(1200);
        await page.evaluate(()=>{
          delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));
        });
      }
      await page.clock.fastForward(500);
      const early=await page.locator('#game').getAttribute('data-mode');
      await page.clock.fastForward(1600);
      const late=await page.locator('#game').getAttribute('data-mode');
      cases.push({width,height,overlap,early,late});
      await page.close();
    }
    await writeFile(dest+'/finish-restore.json',JSON.stringify({revision,cases},null,2));
    for(const c of cases){assert.equal(c.early,'finish',JSON.stringify(c));assert.equal(c.late,'result',JSON.stringify(c));}
  }else if(mode==='history-lifecycle'){
    const cases=[];
    for(const [width,height] of [[402,700],[700,402]]){
      for(const scene of ['intro','battle','finish']){
        const page=await b.newPage({viewport:{width,height},locale:'ja-JP'});
        await start(page,'full');
        await page.clock.install({time:new Date('2026-12-04T14:00:00Z')});
        await page.clock.pauseAt(new Date('2026-12-04T14:00:02Z'));
        const current=()=>page.locator('#game').getAttribute('data-mode');
        await page.locator('#start').dispatchEvent('click');
        await page.waitForSelector('#game[data-mode=intro]');
        if(scene!=='intro')await page.getByRole('button',{name:'導入を飛ばす'}).dispatchEvent('click');
        if(scene==='finish')await page.clock.fastForward(31000);
        assert.equal(await current(),scene);
        await page.clock.fastForward(200);
        const time=await page.locator('#time').textContent();
        await page.evaluate(()=>dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true})));
        const hidden=await current();
        await page.clock.fastForward(5000);
        const old=await current();
        await page.evaluate(()=>dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
        await page.clock.fastForward(200);
        const shown=await current();
        const remaining=await page.locator('#time').textContent();
        const resumed=scene==='finish'?null:await page.locator('#options button.primary').count();
        cases.push({width,height,scene,hidden,old,shown,time,remaining,resumed});
        await page.close();
      }
    }
    await writeFile(dest+'/history-lifecycle.json',JSON.stringify({revision,cases},null,2));
    for(const c of cases){
      const expected=c.scene==='finish'?'finish':'paused';
      assert.equal(c.hidden,expected,JSON.stringify(c));
      assert.equal(c.old,expected,JSON.stringify(c));
      assert.equal(c.shown,expected,JSON.stringify(c));
      if(c.scene==='battle')assert.equal(c.remaining,c.time,JSON.stringify(c));
      if(c.scene==='intro')assert.equal(c.resumed,1,JSON.stringify(c));
    }
  }else if(mode==='perf-interrupt'){
    const page=await b.newPage({viewport:{width:402,height:700},locale:'ja-JP'});
    await start(page,'full');
    const outcome=await page.evaluate(async()=>{
      const errors=[];
      for(const [target,type] of [[window,'resize'],[document,'visibilitychange'],[window,'pagehide'],[document.querySelector('#animals'),'webglcontextlost']]){
        const run=runCoatBenchmark(30000,768);
        // Even an interruption that ends before the next frame must invalidate the trial.
        target.dispatchEvent(new Event(type));
        errors.push(await run.then(()=>null,e=>e.message));
        if(type==='pagehide')window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
        if(type==='webglcontextlost')target.dispatchEvent(new Event('webglcontextrestored'));
      }
      return errors;
    });
    assert.deepEqual(outcome,['viewport changed','visibility changed','page suspended','WebGL context lost']);
    const wrongBudget=await page.evaluate(async()=>{
      const original=window.coatDrawnCards;window.coatDrawnCards=()=>[768,256];
      try{return await runCoatBenchmark(30000,768).then(()=>null,e=>e.message);}
      finally{window.coatDrawnCards=original;}
    });
    assert.equal(wrongBudget,'Actual rendered coat budget differs from the requested trial');
    const overlap=await page.evaluate(async()=>{
      const first=runCoatBenchmark(30000,256);
      const duplicate=await runCoatBenchmark(30000,0).then(()=>null,e=>e.message);
      dispatchEvent(new Event('resize'));
      return [duplicate,await first.then(()=>null,e=>e.message),coatStats().level];
    });
    assert.deepEqual(overlap,['A diagnostic is already using the renderer','viewport changed',768]);
    await page.locator('#start').click();
    await page.getByRole('button',{name:'導入を飛ばす'}).click();
    await page.waitForFunction(()=>coatStats().trace.at(-1)?.mode==='battle');
    const battleGuard=await page.evaluate(()=>runCoatBenchmark(500,768).then(()=>null,e=>e.message));
    assert.equal(battleGuard,'Return to Home before measuring');
    await page.close();
    const failedPreflight=[];
    for(const kind of ['no-secure-context','invalid-coat-digest']){
      const broken=await b.newPage({viewport:{width:402,height:700},locale:'ja-JP'});
      if(kind==='no-secure-context')await broken.addInitScript(()=>{
        Object.defineProperty(globalThis,'isSecureContext',{value:false});
        Object.defineProperty(globalThis.crypto,'subtle',{value:undefined});
      });
      else await broken.route('**/coat-layout.json',async route=>{
        const response=await route.fetch(), layout=await response.json();
        layout.sha='0'.repeat(64);
        await route.fulfill({response,json:layout});
      });
      await start(broken,'full',false);
      failedPreflight.push(await broken.evaluate(()=>runCoatBenchmark(30000,768).then(()=>null,e=>e.message)));
      await broken.close();
    }
    assert.deepEqual(failedPreflight,['Trusted HTTPS or loopback required','Expected coat was not loaded or base includes coat']);
    await writeFile(dest+'/perf-interrupt.json',JSON.stringify({revision,outcome,wrongBudget,overlap,battleGuard,failedPreflight}));
  }else if(mode==='perf'){
    const rows=[];
    for(const [width,height] of [[402,700],[700,402]])for(let trial=1;trial<=Number(process.env.COAT_TRIALS??3);trial++)for(let slot=0;slot<3;slot++){
      const variant=['base','fur','full'][(slot+trial-1)%3];
      const page=await b.newPage({viewport:{width,height},locale:'ja-JP'});
      await start(page,variant);
      const minMs=Number(process.env.COAT_SAMPLE_MS??30000);
      const s=await page.evaluate(([ms,budget])=>runCoatBenchmark(ms,budget),[minMs,Number(process.env.COAT_BUDGET??768)]);
      assert.ok(s.sampleMs>=minMs && s.warmupMs>=9000 && s.latencies.length>0 && s.phase===variant);
      assert.equal(s.quality,variant==='base'?0:s.budget);
      rows.push({...s,width,height,trial,variant,revision,note:'Linux renderer, deterministic active excerpts; not physical touch/display latency'});
      await writeFile(dest+'/perf.json',JSON.stringify(rows,null,2));
      await page.close();
    }
  }
  assert.deepEqual(errors,[]);
}finally{await b.close();await new Promise(r=>serve.close(r));}
