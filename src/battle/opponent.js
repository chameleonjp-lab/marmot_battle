export class Opponent {
  constructor(round) {
    this.style = round % 4;
    this.beat = 0;
    this.next = 750;
    this.plans = [];
  }
  // Only cues already presented on screen enter here. Never inspect pending player inputs.
  observe(event, shownAt) {
    const side = 1 - event.contact;
    if (
      event.actor === 0 &&
      event.type === 'push' &&
      (this.style === 2 || (this.style === 3 && this.beat % 2 === 0))
    ) {
      this.plans.push({ t: shownAt + 280, actor: 1, side, action: 'guard' });
    }
    if (event.actor === 1 && event.type === 'block')
      this.plans.push({ t: shownAt + 280, actor: 1, side, action: 'up' });
  }
  through(time) {
    while (this.next <= time) {
      const action = (side, kind) =>
        this.plans.push({ t: this.next, actor: 1, side, action: kind });
      const side = this.beat % 2;
      if (this.style === 1) {
        action(0, 'push');
        action(1, 'push');
      } else {
        action(this.style === 0 ? 1 : side, 'push');
        if (this.style === 2) action(1 - side, 'guard');
        if (this.style === 3 && this.beat % 3 === 1) action(1 - side, 'regrip');
      }
      this.next += 1450;
      this.beat++;
    }
    const ready = this.plans.filter((e) => e.t <= time);
    this.plans = this.plans.filter((e) => e.t > time);
    return ready;
  }
}
