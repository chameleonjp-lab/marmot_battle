import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../src/battle/match.js';

const cmd = (t, actor, side, action) => ({ t, actor, side, action });
const push = (t, actor, side) => cmd(t, actor, side, 'push');
const guard = (t, actor, side) => cmd(t, actor, side, 'guard');
const up = (t, actor, side) => cmd(t, actor, side, 'up');
const run = (commands, t = 2000) => {
  const m = new Match();
  m.advanceTo(t, commands);
  return m;
};

test('mirrored contacts distinguish a clash from opposite-side trades', () => {
  for (const [delay, position] of [
    [120, 0],
    [121, 1],
  ]) {
    assert.equal(run([push(0, 0, 0), push(delay, 1, 1)]).position, position);
  }
  const m = run([push(0, 0, 0), push(0, 1, 0)]);
  assert.equal(m.position, 0);
  assert.deepEqual(
    m.events.filter((e) => e.type === 'hit').map((e) => e.delta),
    [1, -1],
  );
});
test('mixed contacts, twin counters and guard deadlines', () => {
  assert.equal(run([guard(0, 0, 0), push(399, 1, 1), up(1399, 0, 0), push(890, 0, 1)]).position, 3);
  assert.equal(
    run([0, 1].flatMap((s) => [guard(0, 0, s), push(100, 1, s), up(700, 0, s)])).position,
    4,
  );
  assert.equal(run([guard(0, 0, 0), push(400, 1, 1), up(910, 0, 0)]).position, -1);
  assert.equal(run([guard(0, 0, 0), push(399, 1, 1), up(1400, 0, 0)]).position, 0);
});
test('score window includes the deadline before deciding overtime', () => {
  const m = run([push(29490, 0, 0), push(29500, 1, 0)], 30010);
  assert.equal(m.phase, 'regroup');
  assert.equal(m.position, 0);
  m.overtime();
  m.advanceTo(8000, [push(7500, 1, 0)]);
  assert.deepEqual(m.result, { winner: 1, reason: 'sudden' });
});

test('all 256 four-paw configurations are symmetric under side and actor swaps', () => {
  for (let pattern = 0; pattern < 256; pattern++) {
    const input = [];
    for (let i = 0; i < 4; i++) {
      const n = (pattern >> (2 * i)) & 3,
        actor = i >> 1,
        side = i % 2;
      if (n === 1) input.push(push(0, actor, side));
      if (n >= 2) input.push(guard(0, actor, side));
      if (n === 3) input.push(up(510, actor, side));
    }
    const a = run(input);
    const b = run(input.map((e) => ({ ...e, side: 1 - e.side })));
    const c = run(input.map((e) => ({ ...e, actor: 1 - e.actor })));
    assert.equal(a.position, b.position);
    assert.equal(a.position + c.position, 0);
    assert.deepEqual(
      a.counters,
      b.counters.map((row) => row.toReversed()),
    );
    assert.deepEqual(a.counters, c.counters.toReversed());
  }
});
test('same timestamped inputs give the same replay at 30/60/120 Hz and after a long frame', () => {
  const inputs = [
    push(0, 0, 0),
    push(121, 1, 1),
    guard(1320, 0, 1),
    push(1320, 1, 0),
    up(2010, 0, 1),
  ];
  const expected = run(inputs, 30000);
  for (const step of [1000 / 30, 1000 / 60, 1000 / 120, 1300]) {
    let index = 0;
    const m = new Match();
    for (let f = 1; m.phase === 'battle'; f++) {
      const frame = Math.min(30000, Math.round(f * step)),
        due = [];
      while (index < inputs.length && inputs[index].t <= frame) due.push(inputs[index++]);
      m.advanceTo(frame, due);
    }
    assert.deepEqual(m.events, expected.events);
    assert.deepEqual(m.result, expected.result);
  }
});
test('a simultaneous counter prevents a premature edge; next edge clamps', () => {
  const m = new Match();
  m.position = 7;
  m.advanceTo(1600, [push(0, 0, 0), guard(0, 1, 0), push(0, 0, 1), up(510, 1, 0)]);
  assert.equal(m.position, 6);
  assert.equal(m.result, undefined);
  m.advanceTo(2300, [push(1601, 0, 0), push(1601, 0, 1)]);
  assert.deepEqual(m.result, { winner: 0, reason: 'edge' });
});
test('650 ms recovery and 850 ms regrip allow action at the boundary', () => {
  for (const [start, until] of [
    ['guard', 651],
    ['regrip', 850],
  ]) {
    const m = run([cmd(0, 0, 0, start), up(1, 0, 0), push(until - 1, 0, 0), push(until, 0, 0)]);
    assert.deepEqual(
      m.events.filter((e) => e.type === 'push').map((e) => e.t),
      [until],
    );
  }
});

test('fixed 120 ms scoring window includes the last millisecond without extending', () => {
  for (const delay of [120, 121]) {
    const m = new Match();
    m.advanceTo(620, [push(0, 0, 0), push(delay, 1, 0)]);
    assert.equal(m.position, delay === 120 ? 0 : 1);
    m.advanceTo(742);
    assert.equal(m.position, 0);
  }
  const m = new Match();
  m.score('hit', 0, 0, 1);
  m.advanceTo(110);
  m.score('hit', 0, 1, 1);
  m.advanceTo(120);
  assert.equal(m.position, 2);
  m.advanceTo(220);
  m.score('hit', 1, 0, 1);
  m.advanceTo(339);
  assert.equal(m.position, 2);
  m.advanceTo(340);
  assert.equal(m.position, 1);
});
test('an edge scored on the final tick precedes the time decision', () => {
  const m = new Match();
  m.position = 7;
  m.advanceTo(30010, [push(29500, 0, 0)]);
  assert.deepEqual(m.result, { winner: 0, reason: 'edge' });
  const late = run([push(29501, 0, 0)], 31000);
  assert.equal(late.phase, 'regroup');
  late.overtime();
  assert.equal(late.paws[0][0].mode, 'free');
});
