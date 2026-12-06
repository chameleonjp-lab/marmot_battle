import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { validateEarLayer } from '../src/view/coat-ear.js';

const shape = JSON.parse(readFileSync(new URL('./fixtures/coat-ear-reference.json', import.meta.url)));
test('ear layer requires the pinned model, two intact renderer parts, and normalized bone weights', () => {
  assert.equal(validateEarLayer(shape, shape.model), shape);
  assert.equal(validateEarLayer(shape, '0'.repeat(64)), null);
  assert.equal(validateEarLayer({ ...shape, rows: 'aa' }, shape.model), null);
  for (const tweak of [
    r => r.remove[0]++, r => r.indices[200] = 505, r => r.normals[7] = NaN,
    r => r.skinWeights[12] = 3, r => r.skinWeights.splice(12, 4, 0, 0, 0, 0),
    r => r.skinIndices[0] = 60,
  ]) {
    const copy = structuredClone(shape);
    tweak(copy.rows[0]);
    assert.equal(validateEarLayer(copy, copy.model), null);
  }
});
test('packed ear is lossless in renderer units; missing, truncated, and wrong model payloads are rejected', async () => {
  const { decodeEarLayer } = await import('../src/view/coat-ear.js');
  const buffer=readFileSync(new URL('../public/assets/marmot/coat-ear-v1.bin',import.meta.url));
  const raw=buffer.buffer.slice(buffer.byteOffset,buffer.byteOffset+buffer.byteLength);
  const unpacked=decodeEarLayer(raw,shape.model);
  assert.ok(unpacked);
  for(const [i,row] of shape.rows.entries())
    for(const k of Object.keys(row))
      assert.deepEqual(unpacked.rows[i][k], Array.isArray(row[k]) && !['indices','skinIndices','remove'].includes(k)?row[k].map(Math.fround):row[k],k);
  assert.equal(decodeEarLayer(raw.slice(0,-1),shape.model),null);
  assert.equal(decodeEarLayer(raw,'0'.repeat(64)),null);
  const wrong=raw.slice(0);new DataView(wrong).setUint8(12,0);
  assert.equal(decodeEarLayer(wrong,shape.model),null);
});
