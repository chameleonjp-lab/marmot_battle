import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
const sha=process.env.COAT_REVISION??spawnSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).stdout.trim();
if(!/^[a-f0-9]{40}$/.test(sha))throw Error('Evidence requires the tested commit SHA');
const dest=process.env.COAT_EVIDENCE??'test-results/verify-coat';
mkdirSync(dest,{recursive:true});
const rows=[];
for(const [label,args] of [
  ['test',['npm','test']],['build',['npm','run','build']],['match',['npm','run','test:browser']],
  ['coverage',['node','tests/browser/coat-review.mjs','verify']],['restore',['node','tests/browser/coat-review.mjs','restore']],
]){
  const [command,...params]=args;
  const r=spawnSync(command,params,{stdio:'inherit',env:{...process.env,COAT_EVIDENCE:dest,COAT_REVISION:sha}});
  rows.push({label,exit:r.status,error:r.error?.message??null});
}
writeFileSync(dest+'/verification.json',JSON.stringify({sha,scope:'automated checks only; does not pass G1–G6 or authorize Ready',rows},null,2));
if(rows.some(r=>r.exit!==0))process.exitCode=1;
