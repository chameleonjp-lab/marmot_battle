import {build} from 'esbuild';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const dest=resolve(process.env.COAT_EVIDENCE??'test-results/coat');

await mkdir(dest,{recursive:true});
const script=(await build({stdin:{resolveDir:resolve('.'),contents:`
  import {Vector3} from 'three';
  import {Arena} from './src/view/marmots.js';
  import {Match} from './src/battle/match.js';
  import './src/app.js';
  const draw=Arena.prototype.draw;
  const phase=location.pathname.includes('/fur/')?'fur':'full';
  let arena,locked,tap,shoulder,delay,prev;
  const intervals=[], trace=[];
  document.addEventListener('pointerdown',e=>{
    if(arena&&e.target.matches('#pads [data-side="1"][data-action=push]')&&!tap){
      tap=performance.now();shoulder=arena.rigs[0].byName.scapulaR.quaternion.clone();
    }
  },true);
  Arena.prototype.draw=function(mode,elapsed,match,round){
    arena=this;
    if(locked)return;
    if(phase==='fur'&&this.coat&&!this.visualOnly){
      this.visualOnly=true;
      this.coat.apply=(mode,elapsed)=>this.coat.actors.forEach(a=>a.drawCards(768));
    }
    draw.call(this,mode,elapsed,match,round);
    const now=performance.now();
    if(mode==='battle'){
      if(prev)intervals.push(now-prev);
      if(tap&&!delay&&shoulder.angleTo(this.rigs[0].byName.scapulaR.quaternion)>.01)delay=now-tap;
      prev=now;
    }else prev=0;
    if(mode!==trace.at(-1)?.mode)trace.push({mode,now,position:match?.position,result:match?.result});
  };
  window.coatStats=()=>({active:!!arena?.coat, intervals,delay,trace,level:arena?.coat?.quality.level});
  window.captureAngle=(i,role=0)=>{
    if(!arena)return; locked=true;
    const p=arena.pose; arena.reset();
    for(const r of arena.rigs)r.actor.visible=true;
    draw.call(arena,'intro',450,new Match(),0);
    const r=arena.rigs[role], other=arena.rigs[1-role];
    other.actor.visible=false;
    if(arena.coat)arena.coat.actors[1-role].card.visible=false;
    const cam=arena.camera;
    const details=['head','head','head','palmL','palmL','footL','footL','neck','scapulaL','tail1'];
    const target=r.byName[details[i-18]??'chest'].getWorldPosition(new Vector3());
    const f=new Vector3(-1,0,0).applyQuaternion(r.actor.quaternion);
    const right=new Vector3(0,1,0).applyQuaternion(r.actor.quaternion);
    const deg=Math.PI/180;
    const yaws=[0,45,90,135,180,225,270,315,0,0,45,135,225,315,45,135,225,315,0,270,315,270,270,270,270,290,250,225];
    const pitch=i===8?90:i===9?-90:i>=10&&i<=13?35:i>=14&&i<=17?-35:i===21||i===23?45:i===22||i===24?-50:0;
    const yaw=yaws[i]*deg, elev=pitch*deg;
    const dir=f.clone().multiplyScalar(Math.cos(yaw)).addScaledVector(right,Math.sin(yaw));
    cam.position.copy(target).addScaledVector(dir,680*Math.cos(elev));cam.position.z+=680*Math.sin(elev);
    cam.up.set(0,0,1);
    if(Math.abs(pitch)===90)cam.up.copy(f).multiplyScalar(pitch>0?1:-1);
    cam.lookAt(target);
    const h=i<18?460:[145,145,145,85,85,95,95,145,175,175][i-18];
    cam.left=-h*arena.w/arena.h/2;cam.right=-cam.left;cam.top=h/2;cam.bottom=-h/2;cam.updateProjectionMatrix();
    arena.renderer.render(arena.scene,cam);
  };
  let clip;
  window.captureDuel=(kind,t,swap,light,continuous=false)=>{
    locked=true;
    if(arena.coat){arena.coat.quality.sample=()=>{};arena.coat.quality.level=light?256:768;}
    if(!continuous||t===0){arena.reset();clip=new Match();}
    const m=clip;
    const commands=kind==='grip'?[{actor:swap?1:0,side:swap?1:0,action:'regrip',t:0},{actor:swap?1:0,side:swap?0:1,action:'push',t:0}]:
      [0,1].flatMap(actor=>[0,1].map(side=>({actor,side,action:'push',t:0})));
    if(continuous){m.advanceTo(t,t?[]:commands);draw.call(arena,'battle',t,m,0);}
    else for(let until=0;until<=t;until+=20){m.advanceTo(until,until?[]:commands);draw.call(arena,'battle',until,m,0);}
    return {position:m.position,counters:m.counters,events:m.events,contacts:arena.coat?[...arena.coat.contacting]:[]};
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
const start=async(page,variant)=>{
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'&&/Shader Error|THREE.WebGLProgram/.test(m.text()))errors.push(m.text());});
  await page.goto('http://127.0.0.1:'+serve.address().port+'/'+variant+'/');
  await page.waitForFunction(()=>window.coatStats&&window.coatStats().trace.length>0);
  assert.equal((await page.evaluate(()=>coatStats())).active,variant!=='base');
};
const freezeBattle=async(page)=>{
  await page.locator('#start').click();
  await page.getByRole('button',{name:'導入を飛ばす'}).click();
  await page.waitForSelector('#game[data-mode=battle]');
  const time=new Date('2026-12-04T14:00:00Z');
  await page.clock.install({time});
  await page.clock.pauseAt(new Date(time.valueOf()+2000));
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
    const stats=await page.evaluate(()=>coatStats());
    await page.getByRole('button',{name:'もう一戦'}).tap();
    await page.waitForSelector('#game[data-mode=intro]');
    await writeFile(dest+'/normal-timing.json',JSON.stringify(stats,null,2));
    await context.close();
  }else if(mode==='frames'||mode==='angles'){
    for(const variant of ['base','fur','full']){
      const page=await b.newPage({viewport:{width:700,height:402},locale:'ja-JP'});
      await start(page,variant);
      await freezeBattle(page);
      await page.addStyleTag({content:'#player,.contact,#signal,#status{visibility:hidden}'});
      for(const role of [0,1])for(let i=0;i<28;i++){
        await page.evaluate(([i,r])=>captureAngle(i,r),[i,role]);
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
  }else if(mode==='perf'){
    const rows=[];
    for(const [width,height] of [[402,700],[700,402]])for(let trial=1;trial<=Number(process.env.COAT_TRIALS??3);trial++)for(const variant of ['base','fur','full']){
      const page=await b.newPage({viewport:{width,height},locale:'ja-JP'});
      await start(page,variant);
      await page.locator('#start').click();
      await page.getByRole('button',{name:'導入を飛ばす'}).click();
      await page.waitForSelector('#game[data-mode=battle]');
      await page.waitForTimeout(500);
      await page.locator('#pads [data-side="1"][data-action=push]').click();
      await page.waitForTimeout(Number(process.env.COAT_SAMPLE_MS??30000));
      const s=await page.evaluate(()=>coatStats());
      const durations=s.intervals.slice().sort((a,b)=>a-b),p95=durations[Math.ceil(.95*durations.length)-1];
      rows.push({width,height,trial,variant,p95,shoulder:s.delay,n:durations.length,level:s.level,battleMs:s.trace.find(t=>t.mode==='finish')?.now-s.trace.find(t=>t.mode==='battle')?.now,note:'software renderer; match may end before 30s; not device acceptance'});
      await writeFile(dest+'/perf.json',JSON.stringify(rows,null,2));
      await page.close();
    }
  }
  assert.deepEqual(errors,[]);
}finally{await b.close();await new Promise(r=>serve.close(r));}
