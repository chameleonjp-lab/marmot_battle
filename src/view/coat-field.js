export const LENGTH = 320.427046;
export const MAX_DEPTH = LENGTH * .0035;
export const signedSlide = (pad, surface) => pad.map((v, i) => v - surface[i]);
const relax = (a, b, dt, half) => b + (a - b) * 2 ** (-dt / half);
export class CoatField {
  constructor(count) {
    this.pressure = new Float32Array(count);
    this.compression = new Float32Array(count);
    this.slope = new Float32Array(2 * count);
    this.live = new Set();
    this.last = null;
  }
  reset() {
    this.pressure.fill(0);
    this.compression.fill(0);
    this.slope.fill(0);
    this.live.clear();
    this.last = null;
  }
  depth(i) { return MAX_DEPTH * this.pressure[i]; }
  step(t, paws) {
    if (!Number.isFinite(t) || (this.last !== null && t <= this.last)) return [];
    const dt = this.last === null ? 1000 / 120 : t - this.last;
    this.last = t;
    const target = new Map();
    for (const {indices, weights, pressure, slide} of paws)
      indices.forEach((i, k) => {
        const p = Math.max(0, Math.min(1, weights[k] * pressure));
        if (p > (target.get(i)?.p ?? 0)) {
          target.set(i, {p, slide});
          this.live.add(i);
        }
      });
    const changed = [...this.live];
    for (const i of changed) {
      const {p, slide} = target.get(i) ?? {p: 0, slide: [0, 0]};
      this.pressure[i] = relax(this.pressure[i], p, dt, p > this.pressure[i] ? 35 : 65);
      this.compression[i] = relax(this.compression[i], p, dt, p > this.compression[i] ? 35 : 110);
      for (let k = 0; k < 2; k++) {
        const j = i * 2 + k;
        this.slope[j] = relax(this.slope[j], p * slide[k], dt, 210);
      }
      if (!p && Math.max(this.pressure[i], this.compression[i], Math.abs(this.slope[2*i]), Math.abs(this.slope[2*i+1])) < .01) {
        this.pressure[i] = this.compression[i] = this.slope[2*i] = this.slope[2*i+1] = 0;
        this.live.delete(i);
      }
    }
    return changed;
  }
}
