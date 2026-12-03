import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';

const [source,archive]=process.argv.slice(2);
if(!source||!archive) throw Error('Usage: node tools/prepare-assets.mjs EXTRACTED_V4 ORIGINAL_ZIP');
const digest=createHash('sha256').update(await readFile(archive)).digest('hex');
if(digest!=='572092917ea4f00188cff90c9f71b224025a6df189da6053f861a05cbb64cba1') throw Error('Unexpected v4 source');
const from=path.join(source,'dist/assets'),dest='public/assets/marmot';
const json=async name=>JSON.parse(await readFile(path.join(from,name),'utf8'));
const bones=Object.keys((await json('model.json')).bones);
const keys=await json('ground-keys.json');
const design=await json('motion-design.json');
const pads={};
for(const [limb,point] of Object.entries(design.ground_pad_probes_native)){
  const name=(limb[0]==='F'?'palm':'foot')+limb[1];
  const origin=design.skeleton.find(b=>b.name===name).start;
  pads[limb]=point.map((n,i)=>n-origin[i]);
}
const clips={};
await mkdir(dest,{recursive:true});
for(const id of ['standard','low','probe','dodge','sidestep','regrip','drive','brace','hindbrace','shoulder','doublearch','rejoin']) {
  const bytes=await readFile(path.join(from,'grapple-'+id+'.bin'));
  const frames=bytes.length/(2*250*4);
  const support=await json('grapple-'+id+'-support.json');
  if(bones.length!==60||frames!==support.length) throw Error('Invalid pose count: '+id);
  if(!['standard','low'].includes(id)){
    const timing=await json('grapple-'+id+'-timing.json');
    if(timing.endFrame*2+1!==frames||timing.hz!==60) throw Error('Invalid timing: '+id);
  }
  // Store contact changes as runs. Their indices refer to the same 60 Hz samples.
  const contacts=[];
  let previous;
  support.forEach((pair,index)=>{
    const signature=pair.map(p=>['FL','FR','HL','HR','FL','FR'].reduce((v,foot,i)=>
      v | (Number((i<4?p.planted:p.held).includes(foot))<<i),0));
    const serial=signature.join(',');
    if(serial!==previous) contacts.push([index,...signature]);
    previous=serial;
  });
  clips[id]={frames,contacts};
  await writeFile(path.join(dest,id+'.bin.gz'),gzipSync(bytes,{level:9}));
}
for(const name of ['marmot-lite.glb','THREE-LICENSE.txt']) await copyFile(path.join(from,name),path.join(dest,name));
await writeFile(path.join(dest,'rig.json'),JSON.stringify({digest,bones,keys,pads,clips,hz:60}));
