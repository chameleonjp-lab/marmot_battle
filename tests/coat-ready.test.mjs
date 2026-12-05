import test from 'node:test';
import assert from 'node:assert/strict';
import {blockers} from '../tools/coat-ready.mjs';

const sha='c'.repeat(40), baseSha='a'.repeat(40),
  repo='https://github.com/chameleonjp-lab/marmot_battle',
  pr={number:4,url:repo+'/pull/4',head_sha:sha,base_sha:baseSha,state:'open',merged:false,draft:true},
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
  gates.G2.coverage={cases:enumerated([
    'regrip-while-held','dual-press-single-release','swap-attacker','continuous-slide','recoil-recontact',
  ],{normalView:true,normalSpeed:true,contactVisible:true,pressingSideVisible:true,releaseVisible:true,
    palms:['A-left','A-right','B-left','B-right']})};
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
  return {version:4,sha,gates};
}
const rejected=(mutate,pattern)=>{
  const x=fixture();mutate(x);assert.match(blockers(pr,x,run).join('\n'),pattern);
};
test('complete synthetic schema is structurally valid and never flips the PR',()=>{
  const f=fixture();
  assert.deepEqual(blockers(pr,f,run),[]);
  assert.match(blockers({...pr,draft:false},f,run).join(' '),/Draft/);
  assert.match(blockers({...pr,number:5},f,run).join(' '),/Draft/);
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
  rejected(x=>x.version=2,/v4 acceptance/);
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
  rejected(x=>x.version=3,/v4 acceptance/);
  rejected(x=>x.gates.G1.coverage.angles.pop(),/G1 requires 18 whole/);
  rejected(x=>x.gates.G1.coverage.angles[28].case=x.gates.G1.coverage.angles[0].case,/G1 requires 18 whole/);
  rejected(x=>x.gates.G1.coverage.angles[0].referenceIncluded=false,/G1 requires 18 whole/);
  rejected(x=>x.gates.G1.coverage.angles[1].sha='7'.repeat(40),/G1 requires 18 whole/);
  rejected(x=>x.gates.G1.coverage.motion.pop(),/G1 motion coverage/);
  for(const k of ['normalView','normalSpeed','contactVisible','pressingSideVisible','releaseVisible'])
    rejected(x=>x.gates.G2.coverage.cases[0][k]=false,/G2 requires all five/);
  rejected(x=>x.gates.G2.coverage.cases.forEach(c=>c.palms=c.palms.slice(0,3)),/G2 requires all five/);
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
