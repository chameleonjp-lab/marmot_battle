import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { chromium, webkit } from 'playwright';

const root = resolve('dist');
const variantNames = ['missing','stalled','invalid','normal'];
const earFile = 'assets/marmot/coat-ear-v1.bin';
const mime = { '.html':'text/html', '.js':'text/javascript', '.json':'application/json', '.css':'text/css' };

test('optional ear never blocks the match and invalid bytes keep the original rendering', {timeout: 120000}, async (t) => {
  const closed = new Map();
  const server=createServer(async(req,res)=>{
    const match=new URL(req.url,'http://localhost').pathname.match(/^\/marmot_battle\/([^/]+)\/(.*)$/);
    if(!match||!variantNames.includes(match[1])) return res.writeHead(404).end();
    const [,variant,path]=match;
    const file=resolve(root,path||'index.html');
    if(!file.startsWith(root+sep)) return res.writeHead(404).end();
    if(path===earFile) {
      if(variant==='missing') return res.writeHead(404).end();
      if(variant==='invalid') return res.end(Buffer.alloc(36));
      if(variant==='stalled') {
        res.on('close',()=>closed.get(req.url)?.());
        return;
      }
    }
    try {
      res.setHeader('Content-Type',mime[extname(file)]??'application/octet-stream');
      res.end(await readFile(file));
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>server.close());
  const browser=process.env.CHROMIUM_PATH?
    await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']}):
    await webkit.launch();
  t.after(()=>browser.close());
  for(const [width,height] of [[402,700],[700,402]]) {
    let original;
    for(const variant of variantNames) {
      const page=await browser.newPage({viewport:{width,height},locale:'ja-JP'});
      const prefix='/marmot_battle/'+variant+'/';
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      page.on('console',m=>{if(/WebGLProgram|Shader Error/.test(m.text()))errors.push(m.text());});
      await page.addInitScript(()=>{
        let now=0,id=0,queue=new Map();
        // The fake game clock can submit 35 WebGL frames in a single task.
        // Let the browser present the last frame without ticking the game.
        const paint=window.requestAnimationFrame.bind(window);
        window.afterEarPaint=()=>new Promise(done=>paint(()=>paint(()=>done())));
        Object.defineProperty(performance,'now',{value:()=>now,configurable:true});
        window.requestAnimationFrame=fn=>{queue.set(++id,fn);return id;};
        window.cancelAnimationFrame=n=>queue.delete(n);
        window.advanceEarTest=frames=>{
          for(let i=0;i<frames;i++){
            now+=16;const ready=queue;queue=new Map();
            for(const fn of ready.values())fn(now);
          }
        };
      });
      let timeout, abort;
      if(variant==='stalled') {
        abort=new Promise((pass,fail)=>{
          closed.set(prefix+earFile, pass);
          timeout=setTimeout(()=>fail(new Error('Optional request was not cancelled')),8000);
        });
        // Attach a handler before navigation in case even navigation fails.
        abort.catch(()=>{});
      }
      try {
        await page.goto('http://127.0.0.1:'+server.address().port+prefix);
        if(abort) await abort;
        await page.waitForLoadState('networkidle');
        const step=frames=>page.evaluate(frames=>window.advanceEarTest(frames),frames);
        await step(16);
        await page.locator('#start').dispatchEvent('click');
        await page.waitForSelector('#game[data-mode=intro]');
        await step(28);
        const read=async()=>{
          await page.evaluate(()=>window.afterEarPaint());
          return page.screenshot({animations:'disabled'});
        };
        const shots=[await read()];
        await page.getByRole('button',{name:'導入を飛ばす'}).dispatchEvent('click');
        await step(2);
        await page.waitForSelector('#game[data-mode=battle]');
        await page.locator('#pads [data-side="1"][data-action=push]').evaluate(b=>{
          for(const kind of ['pointerdown','pointerup']){
            const event=new PointerEvent(kind,{button:0,bubbles:true,pointerId:11,pointerType:'touch'});
            Object.defineProperty(event,'timeStamp',{value:performance.now()});
            b.dispatchEvent(event);
          }
        });
        await step(35);
        shots.push(await read());
        await page.locator('#pause').dispatchEvent('click');
        await page.waitForSelector('#game[data-mode=paused]');
        await step(3);
        shots.push(await read());
        assert.deepEqual(errors,[]);
        if(variant==='missing') original=shots;
        else if(variant==='normal') assert.ok(shots.some((shot,i)=>!shot.equals(original[i])), 'the valid layer must actually render');
        else for(let i=0;i<shots.length;i++) {
          const identical=shots[i].equals(original[i]);
          if(!identical && process.env.COAT_EVIDENCE) {
            const base=resolve(process.env.COAT_EVIDENCE,'ear-'+width+'-scene-'+i);
            await writeFile(base+'-missing.png',original[i]);
            await writeFile(base+'-'+variant+'.png',shots[i]);
          }
          assert.ok(identical,width+' '+variant+' scene '+i+' differs from same-build fallback');
        }
      } finally {
        clearTimeout(timeout);
        closed.delete(prefix+earFile);
        await page.close();
      }
    }
  }
});
