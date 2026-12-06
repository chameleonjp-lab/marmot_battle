import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { validateEarLayer } from '../src/view/coat-ear.js';
const source = JSON.parse(readFileSync(new URL('../tests/fixtures/coat-ear-reference.json', import.meta.url)));
assert.ok(validateEarLayer(source, source.model),'Pinned ear source is invalid');

const parts=[Buffer.from('MBE1'),Buffer.from(source.model,'hex')];
for(const row of source.rows){
  for(const [name,typed] of [
    ['positions','f32'],['normals','f32'],['uv','f32'],['color','f32'],
    ['skinIndices','u16'],['skinWeights','f32'],['groom','f32'],['dye','f32'],
    ['ao','f32'],['indices','u16'],
  ]){
    const short=typed==='u16', stride=short?2:4;
    const packed=Buffer.alloc(row[name].length*stride);
    row[name].forEach((value,i)=>short?packed.writeUInt16LE(value,i*stride):packed.writeFloatLE(value,i*stride));
    parts.push(packed);
  }
}
const expected=Buffer.concat(parts);
const actual=readFileSync(new URL('../public/assets/marmot/coat-ear-v1.bin',import.meta.url));
assert.ok(actual.equals(expected),'Packed ear differs from its pinned renderer source');
console.log('Reproduced ear asset:',actual.byteLength,'bytes');
