export const LENGTH = 320.427046;
export const MAX_DEPTH = LENGTH * .0035;
export const signedSlide = (pad, surface) => pad.map((v, i) => v - surface[i]);
const relax = (a, b, decay) => b + (a - b) * decay;
export class CoatField {
  constructor(count) {
    this.pressure = new Float32Array(count);
    this.compression = new Float32Array(count);
    this.slope = new Float32Array(2 * count);
    this.live = new Set();
    this.targets = new Map();
    this.targetPool = [];
    this.last = null;
  }
  reset() {
    this.pressure.fill(0);
    this.compression.fill(0);
    this.slope.fill(0);
    this.live.clear();
    this.targets.clear();
    this.last = null;
  }
  depth(i) { return MAX_DEPTH * this.pressure[i]; }
  step(t, paws) {
    if (!Number.isFinite(t) || (this.last !== null && t <= this.last)) return [];
    const dt = this.last === null ? 1000 / 120 : t - this.last;
    this.last = t;
    // A half-life is a property of the frame, not of a strand. Keep the
    // very same Float32 update order while moving exponentiation out of
    // the vertex loop and pooling only the scratch contacts used this frame.
    const approach = 2 ** (-dt / 35);
    const releasePressure = 2 ** (-dt / 65);
    const releaseCompression = 2 ** (-dt / 110);
    const releaseSlide = 2 ** (-dt / 210);
    const target = this.targets, pool = this.targetPool;
    target.clear();
    let used = 0;
    for (const {indices, weights, pressure, slide} of paws)
      indices.forEach((i, k) => {
        const p = Math.max(0, Math.min(1, weights[k] * pressure));
        const previous = target.get(i);
        // Equal pressure retains the first contact's direction, as before.
        if (p > (previous?.p ?? 0)) {
          const slot = previous ?? (pool[used] ??= {p: 0, slide: null});
          slot.p = p;
          slot.slide = slide;
          if (!previous) {
            used++;
            target.set(i, slot);
            this.live.add(i);
          }
        }
      });
    const changed = [...this.live];
    for (const i of changed) {
      const hit = target.get(i), p = hit?.p ?? 0, slide = hit?.slide;
      this.pressure[i] = relax(this.pressure[i], p, p > this.pressure[i] ? approach : releasePressure);
      this.compression[i] = relax(this.compression[i], p, p > this.compression[i] ? approach : releaseCompression);
      for (let k = 0; k < 2; k++) {
        const j = i * 2 + k;
        this.slope[j] = relax(this.slope[j], p * (slide ? slide[k] : 0), releaseSlide);
      }
      if (!p && Math.max(this.pressure[i], this.compression[i], Math.abs(this.slope[2*i]), Math.abs(this.slope[2*i+1])) < .01) {
        this.pressure[i] = this.compression[i] = this.slope[2*i] = this.slope[2*i+1] = 0;
        this.live.delete(i);
      }
    }
    for (let i = 0; i < used; i++) pool[i].slide = null;
    target.clear();
    return changed;
  }
}
