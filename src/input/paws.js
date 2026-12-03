// The browser may deliver two starts in either order within a timestamp.
export class Pointers {
  constructor() {
    this.clear();
  }
  clear() {
    this.owner = [null, null];
    this.active = new Map();
  }
  batch(events) {
    const commands = [];
    const ordered = events
      .slice()
      .sort(
        (a, b) =>
          a.t - b.t ||
          Number(a.action === 'up') - Number(b.action === 'up') ||
          Number(b.action === 'guard') - Number(a.action === 'guard'),
      );
    for (const event of ordered) {
      const { id, side, action, t } = event;
      if (action === 'up') {
        if (!this.active.has(id)) continue;
        const held = this.active.get(id);
        if (held !== null) {
          this.owner[held] = null;
          commands.push({ actor: 0, side: held, action, t });
        }
        this.active.delete(id);
      } else if (!this.active.has(id)) {
        const accepted = this.owner[side] === null;
        this.active.set(id, accepted ? side : null);
        if (accepted) {
          this.owner[side] = id;
          commands.push({ actor: 0, side, action, t });
        }
      }
    }
    return commands;
  }
}
