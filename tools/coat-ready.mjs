import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const repo='chameleonjp-lab/marmot_battle';
const orientations=['portrait','landscape'];
const variants=['base','fur','full'];
const gateIds=['G1','G2','G3','G4','G5','G6'];
const nonnegative=n=>Number.isFinite(n)&&n>=0;
const positive=n=>Number.isFinite(n)&&n>0;
const text=s=>typeof s==='string'&&s.trim().length>0;
const link=s=>typeof s==='string'&&/^https:\/\/[^\s/?#]+[^\s]*$/i.test(s);
const record=(r,head)=>r?.sha===head&&link(r.url);
const evidence=(r,head)=>Array.isArray(r)&&r.length>0&&r.every(v=>record(v,head));

function metricsFit(m){
  return nonnegative(m?.heldGapPercentL)&&m.heldGapPercentL<=.8&&
    nonnegative(m.plantedSlipPercentL)&&m.plantedSlipPercentL<=.5&&
    nonnegative(m.indentationPercentL)&&m.indentationPercentL<=.35&&m.offTargetPressure===0&&
    nonnegative(m.releasePressurePercent)&&m.releasePressurePercent<1&&
    nonnegative(m.releaseTiltPercent)&&m.releaseTiltPercent<1&&
    nonnegative(m.tailEndDeltaPercentL)&&m.tailEndDeltaPercentL<=.2;
}

function deviceBlockers(d,head,baseSha){
  const fail=[];
  if(!/^[a-f0-9]{40}$/.test(baseSha??'')||baseSha===head||d?.referenceSha!==baseSha){
    fail.push('G6 current main reference does not match the live PR base');
  }
  if(d?.model!=='iPhone 17 Pro'||d?.browser!=='Safari'||!text(d?.iosVersion)||!text(d?.browserVersion))
    fail.push('G6 missing physical Safari device identity');
  if(!Array.isArray(d?.samples)||d.samples.length!==18)
    return [...fail,'G6 requires 18 separately recorded measurements'];
  const seen=new Set(), suite=new Map(), sources=new Set();
  for(const s of d.samples){
    const key=s&&[s.orientation,s.variant,s.trial].join('/');
    if(!s||!orientations.includes(s.orientation)||!variants.includes(s.variant)||
      !Number.isInteger(s.trial)||s.trial<1||s.trial>3||seen.has(key)){
      fail.push('G6 invalid or duplicate measurement cell');continue;
    }
    seen.add(key);
    const v=s.viewport;
    if(!record(s,head)||s.sourceSha!==(s.variant==='base'?baseSha:head)||
       s.observedCardBudget!==(s.variant==='base'?0:768)||s.secureContext!==true||
       s.activeCoat!==(s.variant!=='base')||!positive(s.validSeconds)||s.validSeconds<30||!positive(s.p95Ms)||
       !text(s.inputs)||!text(s.camera)||s.cardBudget!==768||s.interrupted!==false||
       s.recording!==false||!text(s.intervalId)||sources.has(s.intervalId)||
       !positive(v?.width)||!positive(v?.height)||!positive(v?.dpr)||
       (s.orientation==='portrait'?v.width>=v.height:v.width<=v.height)){
      fail.push('G6 invalid measurement '+key);continue;
    }
    sources.add(s.intervalId);
    const config=JSON.stringify([v.width,v.height,v.dpr,s.inputs,s.camera,s.cardBudget]);
    const group=suite.get(s.orientation)??{config,sets:new Map()};
    if(group.config!==config)fail.push('G6 changed comparison conditions '+key);
    group.sets.set(s.variant+'/'+s.trial,s);
    suite.set(s.orientation,group);
  }
  for(const orientation of orientations){
    const group=suite.get(orientation);
    for(let i=1;i<=3;i++){
      const base=group?.sets.get('base/'+i), fur=group?.sets.get('fur/'+i), full=group?.sets.get('full/'+i);
      if(!base||!fur||!full)fail.push('G6 incomplete paired trial '+orientation+'/'+i);
      else if(full.p95Ms>base.p95Ms*1.1)fail.push('G6 draw p95 above +10% in '+orientation+'/'+i);
    }
    const shoulder=d?.shoulder?.[orientation];
    if(!record(shoulder,head)||shoulder?.method!=='physical-display'||
      shoulder.baseSourceSha!==baseSha||shoulder.fullSourceSha!==head||
      !Number.isInteger(shoulder.baseFrames)||shoulder.baseFrames<0||
      !Number.isInteger(shoulder.fullFrames)||shoulder.fullFrames<0||
      shoulder.fullFrames>shoulder.baseFrames+1)
      fail.push('G6 no passing physical shoulder response in '+orientation);
  }
  return fail;
}

export function blockers(pr, receipt, verification) {
  const head=pr?.head_sha;
  if(typeof head!=='string'||!(/^[a-f0-9]{40}$/).test(head))return ['missing PR head'];
  const reasons=[];
  if(pr.state!=='open'||pr.merged!==false||pr.draft!==true||pr.number!==4||
     pr.url!=='https://github.com/'+repo+'/pull/4')reasons.push('not the intended open Draft PR #4');
  if(receipt?.version!==3||receipt.sha!==head)reasons.push('v3 acceptance receipt does not match PR head');
  if(verification?.sha!==head||verification.check!=='verify-coat'||verification.conclusion!=='success'||
     !/^https:\/\/github\.com\/chameleonjp-lab\/marmot_battle\/actions\/runs\/\d+(?:\/job\/\d+)?$/.test(verification.url??''))
    reasons.push('no successful verify-coat check for PR head');
  for(const gate of gateIds){
    const row=receipt?.gates?.[gate];
    if(row?.state!=='pass'||row.sha!==head||!evidence(row.evidence,head))
      reasons.push(gate+' has no passing same-head evidence');
    if(!record(row?.visual,head)||row.visual.state!=='pass'||!text(row.visual.observation))
      reasons.push(gate+' missing same-head passing visual observation');
    if(gate==='G5'&&(!record(row?.metrics,head)||!metricsFit(row.metrics)))
      reasons.push('G5 measured same-head values missing or outside thresholds');
    if(gate==='G6')reasons.push(...deviceBlockers(row?.device,head,pr.base_sha));
  }
  return reasons;
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const files=process.argv.slice(2);
  if(files.length!==3)throw Error('Usage: node tools/coat-ready.mjs live-pr.json acceptance-receipt.json verified-actions.json');
  const failures=blockers(...files.map(file=>JSON.parse(readFileSync(file,'utf8'))));
  console.log(failures.length?'KEEP DRAFT\n'+failures.join('\n'):'Records are structurally consistent only. Maintainer verifies source evidence; no PR state changes.');
  process.exitCode=failures.length?1:0;
}
