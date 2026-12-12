import test from 'node:test';
import assert from 'node:assert/strict';
import { pawCueLayout } from '../src/ui/paw-cues.js';

test('overlapping and crossed wrists leave separate lanes below both animals', () => {
  for (const [w, h] of [[402, 435], [420, 314], [980, 540]]) {
    const paws = [[54, 36], [46, 38], [54, 36], [48, 44]];
    const layout = pawCueLayout(paws, w, h);
    assert.deepEqual(layout, pawCueLayout([...paws].reverse(), w, h));
    const { left, right, top, dip } = layout;
    assert.equal((left + right) / 2, w / 2);
    assert.ok(right - left > 24 && top - 12 > 0.44 * h);
    assert.ok(dip > 0 && top + dip + 12 < h);
  }
});

test('coincident wrist projections at the edges keep both return cues within the field', () => {
  for (const [x, y] of [[0, 0], [100, 100], [50, 50], [0, 100], [100, 0]]) {
    const { left, right, top, dip } = pawCueLayout(Array(4).fill([x, y]), 300, 160);
    assert.ok(left >= 12 && right <= 288 && right - left > 24);
    assert.ok(top >= 12 && top + dip <= 148);
  }
});
