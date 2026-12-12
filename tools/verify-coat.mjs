import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
const sha=process.env.COAT_REVISION??spawnSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).stdout.trim();
if(!/^[a-f0-9]{40}$/.test(sha))throw Error('Evidence requires the tested commit SHA');
const dest=process.env.COAT_EVIDENCE??'test-results/verify-coat';
mkdirSync(dest,{recursive:true});
const rows=[];
const generated=['coat-fields.bin','coat-layout.json'].map(n=>'public/assets/marmot/'+n);
const original=generated.map(path=>readFileSync(path));
const generate=spawnSync(process.execPath,['tools/prepare-coat.mjs'],{stdio:'inherit'});
const identical=generate.status===0 && generated.every((path,i)=>original[i].equals(readFileSync(path)));
if(!identical){
  generated.forEach((path,i)=>writeFileSync(path,original[i]));
  throw Error('Committed coat fields do not match the current reproducible generator');
}
rows.push({label:'reproduce coat maps',exit:0,error:null});
for(const [label,args] of [
  ['test',['npm','test']],['build',['npm','run','build']],['match',['npm','run','test:browser']],
  ['trusted-touch',['node','tests/browser/coat-review.mjs','trusted-touch']],
  ['g2-proof-preflight',['node','tests/browser/coat-review.mjs','g2-proof-preflight']],
  ['angle-framing',['node','tests/browser/coat-review.mjs','angle-framing']],
  ['contact-attribution',['node','tests/browser/coat-review.mjs','contact-attribution']],
  ['coverage',['node','tests/browser/coat-review.mjs','verify']],['ground',['node','tests/browser/coat-review.mjs','floor']],['finish-arm',['node','tests/browser/coat-review.mjs','finish-arm']],['upload',['node','tests/browser/coat-review.mjs','upload']],['restore',['node','tests/browser/coat-review.mjs','restore']],['start-restore',['node','tests/browser/coat-review.mjs','start-restore']],['paused-render',['node','tests/browser/coat-review.mjs','paused-render']],['guard-restore',['node','tests/browser/coat-review.mjs','guard-restore']],['finish-restore',['node','tests/browser/coat-review.mjs','finish-restore']],['history-lifecycle',['node','tests/browser/coat-review.mjs','history-lifecycle']],['quality-rematch',['node','tests/browser/coat-review.mjs','quality-rematch']],['opening-framing',['node','tests/browser/coat-review.mjs','opening-framing']],['result-framing',['node','tests/browser/coat-review.mjs','result-framing']],['pause-framing',['node','tests/browser/coat-review.mjs','pause-framing']],['contact-depth-diagnostic',['node','tests/browser/coat-review.mjs','contact-depth']],['perf-interrupt',['node','tests/browser/coat-review.mjs','perf-interrupt']],
]){
  const [command,...params]=args;
  const r=spawnSync(command,params,{stdio:'inherit',env:{...process.env,COAT_EVIDENCE:dest,COAT_REVISION:sha}});
  rows.push({label,exit:r.status,error:r.error?.message??null});
}
writeFileSync(dest+'/verification.json',JSON.stringify({sha,scope:'automated checks only; does not pass G1–G6 or authorize Ready',rows},null,2));
if(rows.some(r=>r.exit!==0))process.exitCode=1;
