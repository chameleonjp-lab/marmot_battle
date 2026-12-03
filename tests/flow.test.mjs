import test from 'node:test';
import assert from 'node:assert/strict';
import { Opponent } from '../src/battle/opponent.js';
import { Match } from '../src/battle/match.js';
import { messages, initialLanguage } from '../src/ui/messages.js';
test('each rival opens within two seconds; a visible cue matures after 280 ms', () => {
  for (let round = 0; round < 4; round++) {
    const o = new Opponent(round);
    assert.ok(o.through(2000).some((e) => e.action === 'push'));
  }
  const o = new Opponent(2);
  o.observe({ actor: 0, type: 'push', contact: 1 }, 100);
  assert.deepEqual(o.through(379), []);
  assert.equal(o.through(380)[0].t, 380);
});
test('tied match stops for regroup, draws at 8 s; fresh round clears counters', () => {
  const m = new Match();
  m.advanceTo(30000);
  assert.equal(m.phase, 'regroup');
  m.advanceTo(90000);
  assert.equal(m.phase, 'regroup');
  m.overtime();
  m.advanceTo(7999);
  assert.equal(m.result, undefined);
  m.advanceTo(8000);
  assert.deepEqual(m.result, { winner: null, reason: 'draw' });
  assert.deepEqual(new Match().counters, [
    [0, 0],
    [0, 0],
  ]);
});
test('all 15 locales have complete controls, saved choice wins', () => {
  assert.equal(Object.keys(messages).length, 15);
  for (const row of Object.values(messages)) assert.ok(Object.values(row).every(Boolean));
  assert.equal(initialLanguage(null, ['zh-TW']), 'zh-Hant');
  assert.equal(initialLanguage('ja', ['en']), 'ja');
  assert.equal(initialLanguage('bad', ['zz']), 'en');
});
