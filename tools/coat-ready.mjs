import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const repo='chameleonjp-lab/marmot_battle';
const targetPR=6;
const orientations=['portrait','landscape'];
const variants=['base','fur','full'];
const gateIds=['G1','G2','G3','G4','G5','G6'];
const nonnegative=n=>Number.isFinite(n)&&n>=0;
const positive=n=>Number.isFinite(n)&&n>0;
const text=s=>typeof s==='string'&&s.trim().length>0;
const link=s=>typeof s==='string'&&/^https:\/\/[^\s/?#]+[^\s]*$/i.test(s);
const record=(r,head)=>r?.sha===head&&link(r.url);
const evidence=(r,head)=>Array.isArray(r)&&r.length>0&&r.every(v=>record(v,head));

const actors=['A','B'];
const palms=['A-left','A-right','B-left','B-right'];
const poses=['idle','approach','stand','step','press','recoil','disengage','finish'];
const playCases=['full-match-rematch','two-finger-input','overtime','pause-resume',
  'app-switch','orientation','webgl-recovery'];
const touchCases=['regrip-while-held','dual-press-single-release','swap-attacker',
  'continuous-slide','recoil-recontact'];
const visiblyReleases=new Set(['regrip-while-held','dual-press-single-release','recoil-recontact']);
// The checker verifies an explicit review record, not the footage itself.
// Requiring the relevant times and palms prevents a generic "visible" flag
// from being used for a slide, a recontact or a two-paw sequence.
const touchTimeline={
  'regrip-while-held':['hold','detach','keep-holding','recontact'],
  'dual-press-single-release':['hold-first','hold-second','detach','keep-holding'],
  'swap-attacker':['first-press','second-press'],
  'continuous-slide':['slide-start','slide-end'],
  'recoil-recontact':['press-first','press-second'],
};
function touchWitnesses(row,head){
  const phases=touchTimeline[row.case], hits=row.observations;
  const mutual=row.case==='recoil-recontact';
  if(row.directionVisible!==true||!positive(row.clipDurationMs)||!phases||
    !Array.isArray(hits)||hits.length!==(mutual?8:phases.length))return false;
  const union=new Set();
  for(const [i,h] of hits.entries()){
    if(!record(h,head)||h.url!==row.url||
      !row.palms.includes(h.palm)||h.visible!==true||!nonnegative(h.ms)||h.ms>row.clipDurationMs)return false;
    if(i<phases.length&&h.phase!==phases[i])return false;
    if(mutual&&i>=2&&!['detach','recoil','recontact'].includes(h.phase))return false;
    const simultaneous=(row.case==='dual-press-single-release'||mutual)&&i===1;
    if(i>0){
      const prior=hits[i-1].ms;
      if(simultaneous?h.ms!==prior:mutual&&i>2?h.ms<prior:h.ms<=prior)return false;
    }
    union.add(h.palm);
  }
  if(union.size!==row.palms.length)return false;
  const same=(a,b)=>hits[a].palm===hits[b].palm;
  const sameActor=(a,b)=>hits[a].palm[0]===hits[b].palm[0];
  if(row.case==='regrip-while-held')return row.recontactVisible===true&&same(0,2)&&same(1,3)&&
    sameActor(0,1)&&hits[0].palm.endsWith('-right')&&hits[1].palm.endsWith('-left');
  if(row.case==='dual-press-single-release')
    return !same(0,1)&&sameActor(0,1)&&!same(2,3)&&union.size===2;
  if(row.case==='swap-attacker')return !sameActor(0,1);
  if(row.case==='continuous-slide')return same(0,1);
  if(mutual){
    if(row.recontactVisible!==true||sameActor(0,1)||union.size!==2)return false;
    return hits.slice(0,2).every(press=>{
      const phases=hits.slice(2).filter(h=>h.palm===press.palm);
      const byPhase=new Map(phases.map(h=>[h.phase,h.ms]));
      return phases.length===3&&byPhase.size===3&&
        byPhase.get('detach')>press.ms&&byPhase.get('recoil')>press.ms&&
        byPhase.get('recontact')>Math.max(byPhase.get('detach'),byPhase.get('recoil'));
    });
  }
  return false;
}


// These are scope declarations backed by actual files, not an image judge.
// A single success sentence or a diagnostic zoom cannot stand for an entire gate.
function checkedCases(list,keys,head,validate=()=>true) {
  if(!Array.isArray(list)||list.length!==keys.length)return false;
  const remaining=new Set(keys);
  return list.every(r=>record(r,head)&&remaining.delete(r.case)&&validate(r));
}
function coverageBlockers(gate,row,head) {
  const c=row?.coverage;
  if(gate==='G1'){
    const names=actors.flatMap(actor=>[['whole',18],['details',10]].flatMap(([group,n])=>
      Array.from({length:n},(_,i)=>[actor,group,i+1].join('/'))));
    if(!checkedCases(c?.angles,names,head,r=>
      r.sameCamera===true&&r.referenceIncluded===true&&r.beforeIncluded===true&&r.afterIncluded===true))
      return ['G1 requires 18 whole and 10 detail comparisons for each animal, with reference/before/after'];
    if(!checkedCases(c?.motion,['press','head-turn','step','recoil'],head))
      return ['G1 motion coverage missing press, head-turn, step or recoil'];
  }
  if(gate==='G2'){
    const covered=new Set();
    if(!checkedCases(c?.cases,touchCases,head,r=>{
      if(r.normalView!==true||r.normalSpeed!==true||r.contactVisible!==true||r.pressingSideVisible!==true||
        (visiblyReleases.has(r.case)&&r.releaseVisible!==true)||
        !Array.isArray(r.palms)||!r.palms.length||new Set(r.palms).size!==r.palms.length||
        r.palms.some(x=>!palms.includes(x)))return false;
      if(!touchWitnesses(r,head))return false;
      r.palms.forEach(p=>covered.add(p));
      return true;
    })||covered.size!==4)return ['G2 requires all five normal-view motion cases, their timed touch observations, and four observed palms'];
  }
  if(gate==='G3'&&!checkedCases(c?.poses,poses,head,r=>r.floorContactReviewed===true))
    return ['G3 requires eight distinct poses with ground contact reviewed'];
  if(gate==='G4'&&!checkedCases(c?.cases,playCases,head,r=>r.renderedBrowser===true))
    return ['G4 requires seven rendered browser scenarios'];
  return [];
}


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
    const [referenceWidth,referenceHeight]=s.orientation==='portrait'?[402,700]:[700,402];
    if(v.width!==referenceWidth||v.height!==referenceHeight){
      const eq=d.viewportEquivalence?.[s.orientation], alt=eq?.actual;
      if(!record(eq,head)||eq.reference?.width!==referenceWidth||eq.reference?.height!==referenceHeight||
        alt?.width!==v.width||alt?.height!==v.height||alt?.dpr!==v.dpr||
        eq.sameFraming!==true||!text(eq.observation))
        fail.push('G6 unreviewed equivalent viewport '+key);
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
  if(pr.state!=='open'||pr.merged!==false||pr.draft!==true||pr.number!==targetPR||
     pr.url!=='https://github.com/'+repo+'/pull/'+targetPR)reasons.push('not the intended open Draft PR #'+targetPR);
  if(receipt?.version!==6||receipt.sha!==head)reasons.push('v6 acceptance receipt does not match PR head');
  if(verification?.sha!==head||verification.check!=='verify-coat'||verification.conclusion!=='success'||
     !/^https:\/\/github\.com\/chameleonjp-lab\/marmot_battle\/actions\/runs\/\d+(?:\/job\/\d+)?$/.test(verification.url??''))
    reasons.push('no successful verify-coat check for PR head');
  for(const gate of gateIds){
    const row=receipt?.gates?.[gate];
    if(row?.state!=='pass'||row.sha!==head||!evidence(row.evidence,head))
      reasons.push(gate+' has no passing same-head evidence');
    if(!record(row?.visual,head)||row.visual.state!=='pass'||!text(row.visual.observation))
      reasons.push(gate+' missing same-head passing visual observation');
    reasons.push(...coverageBlockers(gate,row,head));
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
