import test from 'node:test';
import assert from 'node:assert/strict';
import { CoatField, MAX_DEPTH, signedSlide } from '../src/view/coat-field.js';

test('overlapping paws use maximum pressure and releasing one does not erase the other', () => {
  const a = new CoatField(5), b = new CoatField(5);
  const paw = (i, pressure) => ({ indices: [i], weights: [1], pressure, slide: [1, 0] });
  a.step(0, [paw(1, 1), paw(1, .6), paw(2, .6)]);
  a.step(500, [paw(1, 1), paw(1, .6), paw(2, .6)]);
  assert.ok(a.depth(1) <= MAX_DEPTH);
  assert.ok(a.depth(2) > 0);
  assert.equal(a.depth(3), 0);
  assert.equal(b.depth(1), 0);
  const before = a.depth(1);
  a.step(500, []);
  assert.equal(a.depth(1), before);
  a.step(2000, [paw(2, .6)]);
  assert.equal(a.depth(1), 0);
  assert.equal(a.slope[2], 0);
  assert.ok(a.depth(2) > 0);
  a.reset();
  assert.equal(a.depth(2), 0);
});
test('world translation of both bodies is not surface sliding', () => {
  assert.deepEqual(signedSlide([2, 0], [2, 0]), [0, 0]);
  assert.deepEqual(signedSlide([3, -1], [2, 0]), [1, -1]);
});
