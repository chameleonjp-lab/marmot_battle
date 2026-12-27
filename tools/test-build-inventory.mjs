import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
// Only anonymous files and a fake compiler; never executes actual entry code.
const here=new URL('.',import.meta.url);
function fixture() {
 const root=mkdtempSync(join(tmpdir(),'inventory-fixture-'));
 mkdirSync(join(root,'tools'));mkdirSync(join(root,'src'));mkdirSync(join(root,'public','nested'),{recursive:true});
 mkdirSync(join(root,'node_modules','esbuild'),{recursive:true});
 copyFileSync(new URL('build.mjs',here),join(root,'tools','build.mjs'));
 if(existsSync(new URL('build-inventory.mjs',here)))copyFileSync(new URL('build-inventory.mjs',here),join(root,'tools','build-inventory.mjs'));
 writeFileSync(join(root,'index.html'),'anonymous HTML');
 writeFileSync(join(root,'src','ui.css'),'anonymous CSS');
 writeFileSync(join(root,'src','app.js'),'never execute fixture entry');
 writeFileSync(join(root,'public','nested','asset.txt'),'anonymous');
 writeFileSync(join(root,'node_modules','esbuild','package.json'),JSON.stringify({name:'esbuild',type:'module',exports:'./index.js'}));
 writeFileSync(join(root,'node_modules','esbuild','index.js'),`
 import {writeFile} from 'node:fs/promises';
 export async function build(opts) {
   const outputs={'dist/game.js':{},'dist/chunk.css':{}};
   await writeFile('dist/game.js','anonymous compiled');
   if(process.env.FIXTURE_MODE!=='missing')await writeFile('dist/chunk.css','anonymous compiler extra');
   if(process.env.FIXTURE_MODE==='escape')outputs['outside.txt']={};
   if(process.env.FIXTURE_MODE==='collision')outputs['dist/index.html']={};
   if(process.env.FIXTURE_MODE==='extra')await writeFile('dist/unreported.txt','unexpected');
   return opts.metafile?{metafile:{outputs}}:{};
 }
 `);
 return root;
}
function run(root,mode='normal') {
 return spawnSync(process.execPath,['tools/build.mjs'],{cwd:root,env:{...process.env,FIXTURE_MODE:mode},encoding:'utf8'});
}
function withFixture(fn){const root=fixture();try{fn(root)}finally{rmSync(root,{recursive:true});}}
test('normal multi-output and repeated build',()=>withFixture(root=>{
 assert.equal(run(root).status,0);assert.equal(run(root).status,0);
 for(const name of ['game.js','chunk.css','nested/asset.txt','index.html','ui.css'])assert.ok(existsSync(join(root,'dist',name)));
}));
test('stale extra file stops success and is not deleted',()=>withFixture(root=>{
 assert.equal(run(root).status,0);const extra=join(root,'dist','retired.bin');writeFileSync(extra,'keep');
 const result=run(root);assert.notEqual(result.status,0);assert.match(result.stderr,/inventory differs/);assert.equal(readFileSync(extra,'utf8'),'keep');
}));
test('missing declared compiler output rejects',()=>withFixture(root=>{
 const result=run(root,'missing');assert.notEqual(result.status,0);assert.match(result.stderr,/inventory differs/);
}));
test('unexpected compiler path rejects',()=>withFixture(root=>{
 const result=run(root,'escape');assert.notEqual(result.status,0);assert.match(result.stderr,/escapes stage/);
}));
test('producer collision rejects before public copies',()=>withFixture(root=>{
 const result=run(root,'collision');assert.notEqual(result.status,0);assert.match(result.stderr,/producer collision/);assert.ok(!existsSync(join(root,'dist','index.html')));
}));
test('unreported compiler file rejects',()=>withFixture(root=>{
 const result=run(root,'extra');assert.notEqual(result.status,0);assert.match(result.stderr,/inventory differs/);
}));
