import test from 'node:test';
import assert from 'node:assert/strict';
import {blockers} from '../tools/coat-ready.mjs';

const sha='c'.repeat(40), baseSha='a'.repeat(40),
  repo='https://github.com/chameleonjp-lab/marmot_battle',
  pr={number:6,url:repo+'/pull/6',head_sha:sha,base_sha:baseSha,state:'open',merged:false,draft:true},
  run={sha,check:'verify-coat',conclusion:'success',url:repo+'/actions/runs/123'};
function fixture(){
  const evidence={sha,url:'https://fixture.invalid/record'};
  const gates=Object.fromEntries([1,2,3,4,5,6].map(n=>['G'+n,{
    state:'pass',sha,evidence:[evidence],visual:{...evidence,state:'pass',observation:'fixture only'},
  }]));
  const enumerated=(cases,props={})=>cases.map(c=>({...evidence,case:c,...props}));
  gates.G1.coverage={angles:enumerated(['A','B'].flatMap(actor=>
    [['whole',18],['details',10]].flatMap(([group,n])=>Array.from({length:n},(_,i)=>actor+'/'+group+'/'+(i+1)))),
    {sameCamera:true,referenceIncluded:true,beforeIncluded:true,afterIncluded:true}),
    motion:enumerated(['press','head-turn','step','recoil'])};
  gates.G2.coverage={cases:Object.entries({
    'regrip-while-held':[['hold','A-right',100],['detach','A-left',260],['keep-holding','A-right',340],['recontact','A-left',550]],
    'dual-press-single-release':[['hold-first','B-left',100],['hold-second','B-right',100],['detach','B-left',260],['keep-holding','B-right',420]],
    'swap-attacker':[['first-press','A-right',120],['second-press','B-left',520]],
    'continuous-slide':[['slide-start','A-left',140],['slide-end','A-left',740]],
    'recoil-recontact':[
      ['press-first','B-right',190],['press-second','A-left',190],
      ['recoil','A-left',260],['detach','B-right',280],['detach','A-left',280],
      ['recoil','B-right',350],['recontact','B-right',700],['recontact','A-left',720],
    ],
  }).map(([c,phases])=>({...evidence,case:c,normalView:true,normalSpeed:true,contactVisible:true,
    pressingSideVisible:true,releaseVisible:true,directionVisible:true,recontactVisible:true,clipDurationMs:1000,
    palms:[...new Set(phases.map(r=>r[1]))],
    observations:phases.map(([phase,palm,ms])=>({...evidence,phase,palm,ms,visible:true})),
  }))};
  gates.G3.coverage={poses:enumerated(['idle','approach','stand','step','press','recoil','disengage','finish'],{floorContactReviewed:true})};
  gates.G4.coverage={cases:enumerated(['full-match-rematch','two-finger-input','overtime','pause-resume',
    'app-switch','orientation','webgl-recovery'],{renderedBrowser:true})};
  gates.G5.metrics={...evidence,heldGapPercentL:.8,plantedSlipPercentL:.5,indentationPercentL:.35,
    offTargetPressure:0,releasePressurePercent:.99,releaseTiltPercent:.99,tailEndDeltaPercentL:.2};
  gates.G6.device={referenceSha:baseSha,model:'iPhone 17 Pro',browser:'Safari',iosVersion:'fixture',browserVersion:'fixture',
    samples:['portrait','landscape'].flatMap(orientation=>['base','fur','full'].flatMap(variant=>[1,2,3].map(trial=>({
      ...evidence,sourceSha:variant==='base'?baseSha:sha,observedCardBudget:variant==='base'?0:768,activeCoat:variant!=='base',secureContext:true,orientation,variant,trial,validSeconds:30,p95Ms:variant==='base'?20:22,
      viewport:{width:orientation==='portrait'?402:700,height:orientation==='portrait'?700:402,dpr:3},
      inputs:'fixture-input',camera:'fixture-camera',cardBudget:768,interrupted:false,recording:false,
      intervalId:[orientation,variant,trial].join('-'),
    })))),
    shoulder:Object.fromEntries(['portrait','landscape'].map(o=>[o,{...evidence,method:'physical-display',baseSourceSha:baseSha,fullSourceSha:sha,baseFrames:2,fullFrames:3}]))};
  return {version:6,sha,gates};
}
const rejected=(mutate,pattern)=>{
  const x=fixture();mutate(x);assert.match(blockers(pr,x,run).join('\n'),pattern);
};
test('complete synthetic schema is structurally valid and never flips the PR',()=>{
  const f=fixture();
  assert.deepEqual(blockers(pr,f,run),[]);
  assert.match(blockers({...pr,draft:false},f,run).join(' '),/Draft/);
  for(const n of [4,5,7]){
    const url=repo+'/pull/'+n;
    for(const other of [{number:n},{url},{number:n,url}])
      assert.match(blockers({...pr,...other},f,run).join(' '),/Draft PR #6/);
  }
  for(const patch of [{sha:'a'.repeat(40)},{conclusion:'skipped'},{url:'https://github.com/another/work/actions/runs/123'}])
    assert.match(blockers(pr,f,{...run,...patch}).join(' '),/no successful/);
});
test('readiness rejects stale, absent, non-links, failed and unreviewed evidence in every gate',()=>{
  for(const gate of ['G1','G2','G3','G4','G5','G6']){
    const p=new RegExp(gate);
    rejected(x=>x.gates[gate].state='unverified',p);
    rejected(x=>x.gates[gate].evidence='not a list',p);
    rejected(x=>x.gates[gate].evidence=[{sha:'a'.repeat(40),url:'https://fixture.invalid/stale'}],p);
    rejected(x=>x.gates[gate].visual.state='fail',p);
    rejected(x=>delete x.gates[gate].visual.observation,p);
  }
});
test('G5 validates finite measurements, strict release cutoffs and unchanged thresholds',()=>{
  const rejects={heldGapPercentL:.8001,plantedSlipPercentL:.5001,indentationPercentL:.3501,
    offTargetPressure:1e-6,releasePressurePercent:1,releaseTiltPercent:1,tailEndDeltaPercentL:.2001};
  for(const [key,value] of Object.entries(rejects))rejected(x=>x.gates.G5.metrics[key]=value,/G5 measured/);
  for(const value of [undefined,-1,NaN,Infinity,'0'])rejected(x=>x.gates.G5.metrics.heldGapPercentL=value,/G5 measured/);
});
test('G6 rejects simulated, duplicate, short, interrupted, recorded, changed, slow and stale measurements',()=>{
  const fail=(fn,p)=>rejected(x=>fn(x.gates.G6.device),p??/G6/);
  fail(d=>d.model='Linux',/physical Safari/);
  fail(d=>d.samples=18,/18 separately/);
  fail(d=>d.samples[1]={...d.samples[0]},/duplicate/);
  fail(d=>d.samples[1].intervalId=d.samples[0].intervalId,/invalid measurement/);
  for(const [key,value] of [['validSeconds',29.99],['interrupted',true],['recording',true],['cardBudget',256],
    ['p95Ms',0],['sha','a'.repeat(40)]])fail(d=>d.samples[0][key]=value,/invalid measurement/);
  for(const key of ['inputs','camera','viewport'])
    fail(d=>d.samples[1][key]=key==='viewport'?{width:403,height:700,dpr:3}:'changed',/changed comparison/);
  fail(d=>d.samples.find(x=>x.variant==='full').p95Ms=22.01,/p95 above/);
  fail(d=>d.shoulder.landscape.method='request-animation-frame',/physical shoulder/);
  fail(d=>d.shoulder.portrait.fullFrames=4,/physical shoulder/);
});

test('G6 rejects baseline substitutions and distinguishes requested from measured strand count',()=>{
  rejected(x=>x.version=2,/v6 acceptance/);
  rejected(x=>x.gates.G6.device.samples[0].secureContext=false,/invalid measurement/);
  rejected(x=>x.gates.G6.device.samples.find(s=>s.variant==='full').activeCoat=false,/invalid measurement/);
  rejected(x=>x.gates.G6.device.referenceSha=sha,/main reference/);
  rejected(x=>x.gates.G6.device.samples.find(s=>s.variant==='base').sourceSha=sha,/invalid measurement/);
  rejected(x=>x.gates.G6.device.samples.find(s=>s.variant==='base').observedCardBudget=768,/invalid measurement/);
  rejected(x=>x.gates.G6.device.samples.find(s=>s.variant==='fur').observedCardBudget=256,/invalid measurement/);
  rejected(x=>x.gates.G6.device.samples.find(s=>s.variant==='full').sourceSha=baseSha,/invalid measurement/);
  rejected(x=>x.gates.G6.device.shoulder.portrait.baseSourceSha=sha,/physical shoulder/);
  assert.match(blockers({...pr,base_sha:'f'.repeat(40)},fixture(),run).join(' '),/main reference/);
});

test('coverage cannot substitute duplicate angles, motion tags or crops for acceptance',()=>{
  rejected(x=>x.version=3,/v6 acceptance/);
  rejected(x=>x.gates.G1.coverage.angles.pop(),/G1 requires 18 whole/);
  rejected(x=>x.gates.G1.coverage.angles[28].case=x.gates.G1.coverage.angles[0].case,/G1 requires 18 whole/);
  rejected(x=>x.gates.G1.coverage.angles[0].referenceIncluded=false,/G1 requires 18 whole/);
  rejected(x=>x.gates.G1.coverage.angles[1].sha='7'.repeat(40),/G1 requires 18 whole/);
  rejected(x=>x.gates.G1.coverage.motion.pop(),/G1 motion coverage/);
  for(const k of ['normalView','normalSpeed','contactVisible','pressingSideVisible','releaseVisible'])
    rejected(x=>x.gates.G2.coverage.cases[0][k]=false,/G2 requires all five/);
  rejected(x=>x.gates.G2.coverage.cases[1].palms=x.gates.G2.coverage.cases[1].palms.slice(0,1),/G2 requires all five/);
  rejected(x=>x.gates.G3.coverage.poses[0].floorContactReviewed=false,/G3 requires eight/);
  rejected(x=>x.gates.G4.coverage.cases[1].renderedBrowser=false,/G4 requires seven/);
});

test('G6 asks for equivalence evidence when physical Safari reports a different content viewport',()=>{
  const f=fixture(),d=f.gates.G6.device;
  const v={width:402,height:741,dpr:3};
  for(const trial of d.samples.filter(r=>r.orientation==='portrait'))trial.viewport=v;
  assert.match(blockers(pr,f,run).join(' '),/unreviewed equivalent viewport/);
  d.viewportEquivalence={portrait:{
    sha,url:'https://fixture.invalid/equivalent',reference:{width:402,height:700},actual:{...v},
    sameFraming:true,observation:'fixture only',
  }};
  assert.deepEqual(blockers(pr,f,run),[]);
  d.viewportEquivalence.portrait.actual.height=742;
  assert.match(blockers(pr,f,run).join(' '),/unreviewed equivalent viewport/);
});

test('G2 refuses declarations that omit visible direction, two independent paws, recontact, or clip time',()=>{
  const check=(i,change)=>rejected(x=>change(x.gates.G2.coverage.cases[i]),/G2 requires all five/);
  check(3,c=>c.directionVisible=false);
  check(1,c=>c.observations[1].ms=c.observations[0].ms+1);
  check(1,c=>c.observations[3].palm=c.observations[2].palm);
  check(0,c=>c.observations[2].palm=c.observations[1].palm);
  check(0,c=>c.observations[3].ms=c.observations[2].ms);
  check(2,c=>c.observations[1].palm=c.observations[0].palm);
  check(3,c=>c.observations[1].url='https://fixture.invalid/other-clip');
  check(3,c=>c.observations[1].ms=c.clipDurationMs+1);
  check(3,c=>c.observations[0].visible=false);
  check(4,c=>c.recontactVisible=false);
  check(4,c=>c.observations.pop());
  check(4,c=>c.observations[2].sha='9'.repeat(40));
});

const replaceG2Palm=(i,from,to)=>x=>{
  const item=x.gates.G2.coverage.cases[i];
  item.observations=item.observations.map(o=>o.palm===from?{...o,palm:to}:o);
  item.palms=[...new Set(item.observations.map(o=>o.palm))];
};
test('G2 rejects using the opponent’s paw as the regrip or bilateral partner',()=>{
  rejected(replaceG2Palm(0,'A-left','B-left'),/G2 requires all five/);
  rejected(replaceG2Palm(1,'B-right','A-right'),/G2 requires all five/);
  rejected(x=>{
    const r=x.gates.G2.coverage.cases[0];
    r.observations=r.observations.map(o=>({...o,palm:o.palm==='A-left'?'A-right':'A-left'}));
  },/G2 requires all five/);
});
test('G2 requires a timed simultaneous press witness from both animals',()=>{
  rejected(x=>{
    const item=x.gates.G2.coverage.cases[4],template=item.observations[0];
    item.palms=['B-right'];
    item.observations=[['press','B-right',190],['detach','B-right',280],['recontact','B-right',700]]
      .map(([phase,palm,ms])=>({...template,phase,palm,ms}));
  },/G2 requires all five/);
});

test('G2 mutual press rejects staggered pressing and incomplete or mismapped recoil',()=>{
  const check=fn=>rejected(x=>fn(x.gates.G2.coverage.cases[4]),/G2 requires all five/);
  check(r=>r.observations[1].ms++);
  check(r=>r.observations[3].phase='recoil');
  check(r=>r.observations[7].palm='B-right');
  check(r=>r.observations[2].ms=r.observations[1].ms);
  check(r=>r.observations[0].palm='A-right');
  rejected(x=>x.version=5,/v6 acceptance/);
});
