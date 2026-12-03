import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {extname,resolve,sep} from 'node:path';
import {webkit,chromium} from 'playwright';

const root=resolve('dist');
const serve=createServer(async(req,res)=>{
  const name=new URL(req.url,'http://localhost').pathname;
  const prefix='/marmot_battle/';
  const path=resolve(root,name.slice(prefix.length)||'index.html');
  if(!name.startsWith(prefix)||!path.startsWith(root+sep)){res.writeHead(404).end();return;}
  try{
    const data=await readFile(path);
    res.setHeader('Content-Type',({'.html':'text/html','.css':'text/css','.js':'text/javascript','.json':'application/json'})[extname(path)]??'application/octet-stream');
    res.end(data);
  }catch{res.writeHead(404).end();}
});
test('public entry, glTF, basic duel and pause work below the project path',async t=>{
  await new Promise(r=>serve.listen(0,'127.0.0.1',r));t.after(()=>serve.close());
  const browser=process.env.CHROMIUM_PATH?await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']}):await webkit.launch();
  t.after(()=>browser.close());await mkdir('test-results',{recursive:true});
  for(const [width,height] of [[402,700],[700,402]]){
    const page=await browser.newPage({viewport:{width,height},locale:'ja-JP',hasTouch:true});const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto('http://127.0.0.1:'+serve.address().port+'/marmot_battle/');
    await page.locator('#start').click();
    await page.waitForSelector('#game[data-mode=intro],#game[data-mode=battle]',{timeout:25000});
    if(await page.locator('#game').getAttribute('data-mode')==='intro')await page.locator('#options button').click();
    await page.waitForSelector('#game[data-mode=battle]');
    const rects=await page.locator('#pads button').evaluateAll(bs=>bs.map(b=>b.getBoundingClientRect().toJSON()));
    for(const b of rects){assert.ok(b.height>=56 && b.x>=0 && b.y>=0 && b.right<=width && b.bottom<=height);}
    await page.screenshot({path:'test-results/battle-'+width+'.png'});
    await page.locator('#pads [data-side="1"][data-action=push]').tap();
    await page.locator('#pause').click();
    await page.waitForSelector('#game[data-mode=paused]');
    const clock=await page.locator('#time').innerText();
    await page.waitForTimeout(200);assert.equal(await page.locator('#time').innerText(),clock);
    await page.getByRole('button',{name:'再開',exact:true}).click();
    await page.waitForSelector('#game[data-mode=battle]');assert.deepEqual(errors,[]);await page.close();
  }
});
