import test from 'node:test';
import assert from 'node:assert/strict';
import { Pointers } from '../src/input/paws.js';
import { Match } from '../src/battle/match.js';
test('simultaneous guard priority, ignored third finger never inherits, crossing leaves ownership intact', () => {
  for (const order of [false, true]) {
    const p = new Pointers();
    const starts = [
      { t: 0, side: 0, action: 'push', id: 1 },
      { t: 0, side: 0, action: 'guard', id: 2 },
    ];
    if (order) starts.reverse();
    assert.deepEqual(
      p.batch(starts).map((x) => x.action),
      ['guard'],
    );
    p.batch([{ t: 1, side: 1, action: 'push', id: 3 }]);
    assert.deepEqual(
      p.batch([{ t: 200, side: 1, action: 'up', id: 2 }]).map((x) => x.side),
      [0],
    );
    assert.deepEqual(p.owner, [null, 3]);
    assert.deepEqual(p.batch([{ t: 210, action: 'up', id: 1 }]), []);
  }
});
test('releasing only the bracing finger produces one counter and the other push', () => {
  const p = new Pointers(),
    m = new Match();
  const cmds = p.batch([
    { id: 7, side: 0, action: 'guard', t: 0 },
    { id: 8, side: 1, action: 'push', t: 100 },
    { id: 7, action: 'up', t: 600 },
  ]);
  m.advanceTo(1500, [...cmds, { actor: 1, side: 1, action: 'push', t: 50 }]);
  assert.equal(m.position, 3);
  assert.deepEqual(m.counters[0], [1, 0]);
  assert.equal(p.owner[1], 8);
});
