import test from 'node:test';
import assert from 'node:assert/strict';
import {blockers} from '../tools/coat-ready.mjs';
test('readiness rejects stale commit, unrun Actions, partial evidence and simulated devices',()=>{
  const sha='c'.repeat(40), pr={head_sha:sha,state:'open',merged:false};
  const rows=Object.fromEntries([1,2,3,4,5,6].map(n=>['G'+n,{state:'pass',sha,evidence:['verified-record'],visual:{sha}}]));
  rows.G6.device={model:'iPhone 17 Pro',browser:'Safari',samples:18};
  const run={sha,check:'verify-coat',conclusion:'success',url:'ci-record'};
  assert.deepEqual(blockers(pr,{sha,gates:rows},run),[]);
  for(const [patch,pattern] of [
    [{G1:{...rows.G1,state:'unverified'}},/G1/],
    [{G5:{...rows.G5,visual:{sha:'old'}}},/G5/],
    [{G6:{...rows.G6,device:{model:'Linux',browser:'Chromium',samples:18}}},/18 physical/],
  ])assert.match(blockers(pr,{sha,gates:{...rows,...patch}},run).join(' '),pattern);
  assert.match(blockers(pr,{sha,gates:rows},{...run,sha:'a'.repeat(40)}).join(' '),/no successful/);
  assert.match(blockers(pr,{sha,gates:rows},{...run,conclusion:'skipped'}).join(' '),/no successful/);
});
