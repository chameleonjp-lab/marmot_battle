import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function blockers(pr, receipt, verification) {
  const head=pr?.head_sha;
  if(!/^[a-f0-9]{40}$/.test(head??''))return ['missing PR head'];
  const reasons=[];
  if(pr.state!=='open'||pr.merged)reasons.push('PR is not open/unmerged');
  if(receipt?.sha!==head)reasons.push('acceptance receipt does not match PR head');
  if(verification?.sha!==head||verification.check!=='verify-coat'||verification.conclusion!=='success'||!verification.url)
    reasons.push('no successful verify-coat check for PR head');
  for(const gate of ['G1','G2','G3','G4','G5','G6']){
    const row=receipt?.gates?.[gate];
    if(row?.state!=='pass'||row.sha!==head||!row.evidence?.length)
      reasons.push(gate+' has no passing same-head evidence');
    if(['G1','G2','G3','G5','G6'].includes(gate)&&row?.visual?.sha!==head)reasons.push(gate+' missing same-head visual observation');
    if(gate==='G6'&&(row?.device?.model!=='iPhone 17 Pro'||row?.device?.browser!=='Safari'||row?.device?.samples!==18))
      reasons.push('G6 missing all 18 physical-device measurements');
  }
  return reasons;
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const files=process.argv.slice(2);
  if(files.length!==3)throw Error('Usage: node tools/coat-ready.mjs live-pr.json signed-acceptance-receipt.json verified-actions.json');
  const failures=blockers(...files.map(file=>JSON.parse(readFileSync(file,'utf8'))));
  console.log(failures.length?'KEEP DRAFT\n'+failures.join('\n'):'Records are consistent; maintainer verifies provenance and decides Ready.');
  process.exitCode=failures.length?1:0;
}
