import { free, change, resolveContact, WINDOW } from './contact.js';

export class Match {
  constructor() {
    this.position = 0;
    this.counters = [
      [0, 0],
      [0, 0],
    ];
    this.events = [];
    this.phase = 'battle';
    this.resetClock(30000);
  }
  resetClock(limit) {
    this.now = 0;
    this.limit = limit;
    this.paws = [
      [free(), free()],
      [free(), free()],
    ];
    this.window = null;
  }
  overtime() {
    if (this.phase !== 'regroup') return;
    this.phase = 'overtime';
    this.resetClock(8000);
    this.events = [];
  }
  emit(type, actor, contact, delta = 0) {
    this.events.push({ type, actor, contact, t: this.now, delta });
  }
  score(type, actor, contact, units) {
    const delta = actor === 0 ? units : -units;
    this.emit(type, actor, contact, delta);
    this.window ??= { due: this.now + WINDOW, sum: 0 };
    this.window.sum += delta;
  }
  finish(reason) {
    this.result = { winner: this.position === 0 ? null : Number(this.position < 0), reason };
    this.phase = 'done';
  }
  release({ actor, side }) {
    const paw = this.paws[actor][side];
    if (paw.mode === 'return') {
      this.counters[actor][side]++;
      this.score('counter', actor, actor === 0 ? side : 1 - side, 2);
      change(this.paws[1 - actor][1 - side], 'recover', this.now);
      change(paw, 'recover', this.now);
    } else if (paw.mode === 'guard') change(paw, 'recover', this.now);
  }
  tick(t, inputs) {
    this.now = t;
    for (const p of this.paws.flat()) {
      if (p.due !== t) continue;
      if (p.mode === 'recover' || p.mode === 'regrip') change(p, 'free', t);
      else if (p.mode === 'guard') change(p, 'recover', t);
    }
    for (const { actor, side, action } of inputs) {
      const p = this.paws[actor][side];
      if (p.mode === 'free' && ['guard', 'push', 'regrip'].includes(action)) {
        change(p, action, t);
        this.emit(action, actor, actor === 0 ? side : 1 - side);
      }
    }
    for (const contact of [0, 1]) resolveContact(this, contact, t);
    for (const input of inputs) if (input.action === 'up') this.release(input);
    for (const [actor, row] of this.paws.entries())
      for (const [side, p] of row.entries()) {
        if (p.mode === 'return' && p.due === t) {
          change(p, 'recover', t);
          change(this.paws[1 - actor][1 - side], 'recover', t);
        }
      }
    if (this.window && (this.window.due === t || t === this.limit)) {
      this.position = Math.max(-8, Math.min(8, this.position + this.window.sum));
      this.emit('move', null, null, this.window.sum);
      this.window = null;
      if (Math.abs(this.position) === 8) this.finish('edge');
      else if (this.phase === 'overtime' && this.position) this.finish('sudden');
    }
    if (t === this.limit && !this.result) {
      if (this.position) this.finish('time');
      else if (this.phase === 'overtime') this.finish('draw');
      else this.phase = 'regroup';
    }
  }
  advanceTo(target, inputs = []) {
    if (target < this.now) return;
    // Callers supply all inputs through target together, in integer milliseconds.
    const commands = inputs
      .filter((e) => e.t >= this.now && e.t <= target)
      .sort((a, b) => a.t - b.t || Number(b.action === 'guard') - Number(a.action === 'guard'));
    let i = 0;
    while (this.phase === 'battle' || this.phase === 'overtime') {
      const time = Math.min(
        commands[i]?.t ?? Infinity,
        this.window?.due ?? Infinity,
        this.limit,
        ...this.paws.flat().map((p) => p.due),
      );
      if (time > target) {
        this.now = target;
        break;
      }
      const begin = i;
      while (commands[i]?.t === time) i++;
      this.tick(time, commands.slice(begin, i));
    }
  }
}
