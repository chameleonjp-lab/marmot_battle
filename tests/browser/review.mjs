import { build } from 'esbuild';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// Only the local inspection bundle wraps the renderer. The shipped game has no debug controls.
export async function inspectMotion(browser, url) {
  const instrumented = await build({
    stdin: {
      contents: `
    import {Arena} from './src/view/marmots.js';
    import {Match} from './src/battle/match.js';
    import './src/app.js';
    const draw=Arena.prototype.draw;
    let arena, probe, prev, pendingTap, onset;
    const intervals=[];
    const start=performance.now();
    document.addEventListener('pointerdown',e=>{
      if(e.target.matches('#pads [data-side="1"][data-action=push]')){
        pendingTap=performance.now();probe=arena.rigs[0].byName.scapulaR.quaternion.clone();
      }
    },true);
    Arena.prototype.draw=function(mode,elapsed,match,round){
      if(window.lockPose)return;
      draw.call(this,mode,elapsed,match,round);arena=this;
      const now=performance.now();
      if(window.loadedMs===undefined)window.loadedMs=now-start;
      if(mode==='battle'){
        if(prev!==undefined)intervals.push(now-prev);
        if(pendingTap && match.paws[0][1].mode==='push' && probe.angleTo(this.rigs[0].byName.scapulaR.quaternion)>.01){
          onset=now-pendingTap;pendingTap=null;
        }
        prev=now;
      }else prev=undefined;
    };
    window.measure=()=>({loadedMs:window.loadedMs,intervals,onset});
    window.capture=(id)=>{
      window.lockPose=true;
      const match=new Match();
      const openings=['probe','dodge','sidestep','shoulder'];
      let mode='battle',t=250,round=0;
      const command=(actor,side,action,t=0)=>({actor,side,action,t});
      let inputs=[];
      if(openings.includes(id)){mode='intro';round=openings.indexOf(id);t=2350;}
      else if(id==='rejoin'){mode='regroup';t=650;}
      else if(id==='regrip'){inputs=[command(1,1,'regrip')];t=420;}
      else if(id==='drive')inputs=[command(0,1,'push')];
      else if(id==='hindbrace')inputs=[command(0,1,'guard')];
      else if(id==='brace'){inputs=[command(1,1,'push'),command(0,0,'guard'),command(0,0,'up',600)];t=700;}
      else if(id==='doublearch'){inputs=[0,1].flatMap(a=>[0,1].map(s=>command(a,s,'push')));t=750;}
      else inputs=[command(0,0,'guard'),command(0,1,'push')];
      match.advanceTo(t,inputs);arena.reset();
      draw.call(arena,mode,t,match,round);
    };
  `,
      resolveDir: resolve('.'),
    },
    bundle: true,
    format: 'esm',
    target: 'es2022',
    write: false,
  });
  const results = [];
  for (const [width, height] of [
    [402, 700],
    [700, 402],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      hasTouch: true,
      locale: 'ja-JP',
    });
    try {
      await page.route('**/game.js', (r) =>
        r.fulfill({ contentType: 'text/javascript', body: instrumented.outputFiles[0].text }),
      );
      await page.goto(url);
      await page.waitForFunction(() => window.loadedMs !== undefined);
      await page.locator('#start').dispatchEvent('click');
      await page.waitForSelector('#game[data-mode=battle]');
      await page.locator('#pads button[data-side="1"][data-action=push]').tap({ force: true });
      await page.waitForFunction(
        () => window.measure().onset != null && window.measure().intervals.length >= 10,
      );
      const { loadedMs, intervals, onset } = await page.evaluate(() => window.measure());
      intervals.sort((a, b) => a - b);
      const q = (p) => Math.round(intervals[Math.ceil(p * intervals.length) - 1]);
      results.push({
        width,
        height,
        frames: intervals.length,
        loadMs: Math.round(loadedMs),
        medianMs: q(0.5),
        p95Ms: q(0.95),
        tapToShoulderMs: Math.round(onset),
      });
      if (width === 402) {
        // Same production camera, animation composition and bones. Omit stale match UI from the crop.
        await page.addStyleTag({ content: '#player,.contact,#signal{visibility:hidden}' });
        for (const id of [
          'probe',
          'dodge',
          'sidestep',
          'regrip',
          'drive',
          'brace',
          'hindbrace',
          'shoulder',
          'doublearch',
          'rejoin',
          'mixed',
        ]) {
          await page.evaluate((id) => window.capture(id), id);
          await page.locator('#field').screenshot({ path: 'test-results/motion-' + id + '.png' });
        }
      }
    } finally {
      await page.close();
    }
  }
  await writeFile('test-results/timing.json', JSON.stringify(results, null, 2));
  console.log('Emulated rendering samples', results);
}
