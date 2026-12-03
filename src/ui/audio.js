const tones = {
  hit: [145, 70],
  block: [310, 160],
  counter: [190, 445],
  clash: [115, 86],
  end: [392, 587],
};
export class Audio {
  constructor(enabled) {
    this.enabled = enabled;
    this.active = new Set();
  }
  unlock() {
    if (!this.enabled) return;
    try {
      this.context ??= new (window.AudioContext || window.webkitAudioContext)();
      this.context.resume().catch(() => {});
    } catch {}
  }
  stop() {
    for (const osc of this.active) {
      try {
        osc.stop();
      } catch {}
    }
  }
  play(kind) {
    const ctx = this.context,
      notes = tones[kind];
    if (!this.enabled || !ctx || ctx.state !== 'running' || !notes) return;
    const osc = ctx.createOscillator(),
      volume = ctx.createGain(),
      now = ctx.currentTime;
    osc.type = kind === 'block' ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(notes[0], now);
    osc.frequency.exponentialRampToValueAtTime(notes[1], now + 0.13);
    volume.gain.setValueAtTime(0.0001, now);
    volume.gain.exponentialRampToValueAtTime(0.1, now + 0.012);
    volume.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
    osc.connect(volume).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.21);
    this.active.add(osc);
    osc.onended = () => {
      osc.disconnect();
      volume.disconnect();
      this.active.delete(osc);
    };
  }
}
