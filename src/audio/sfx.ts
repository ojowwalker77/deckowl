// Every sound is synthesised here; there are no audio files.
// The context only starts on his first touch, as browsers require.

type Wave = OscillatorType;

export class Sfx {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private wet: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  muted = false;

  /** Call from a tap or key press. Safe to call again. */
  unlock() {
    if (this.muted) return;
    try {
      if (!this.ctx) {
        const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return;
        const ctx = new Ctor();
        this.ctx = ctx;
        this.out = ctx.createGain();
        this.out.gain.value = 0.5;
        const comp = ctx.createDynamicsCompressor();
        this.out.connect(comp).connect(ctx.destination);
        // a short feedback echo stands in for a room
        const delay = ctx.createDelay(0.5);
        delay.delayTime.value = 0.19;
        const fb = ctx.createGain();
        fb.gain.value = 0.34;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 2600;
        this.wet = ctx.createGain();
        this.wet.gain.value = 0.5;
        this.wet.connect(delay);
        delay.connect(lp).connect(fb).connect(delay);
        lp.connect(this.out);
        const len = ctx.sampleRate;
        this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
        const d = this.noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume();
    } catch {
      this.ctx = null;
    }
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.out && this.ctx) this.out.gain.setTargetAtTime(m ? 0 : 0.5, this.ctx.currentTime, 0.02);
  }

  private get ready() {
    return !this.muted && this.ctx && this.out && this.ctx.state === 'running';
  }

  private tone(freq: number, at: number, dur: number, gain: number, wave: Wave = 'sine', o: { to?: number; wet?: number; attack?: number } = {}) {
    if (!this.ready) return;
    const ctx = this.ctx!, t = ctx.currentTime + at;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(freq, t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + (o.attack ?? 0.008));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(this.out!);
    if (o.wet && this.wet) {
      const w = ctx.createGain();
      w.gain.value = o.wet;
      g.connect(w).connect(this.wet);
    }
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  private noise(at: number, dur: number, gain: number, from: number, to: number, q = 1, type: BiquadFilterType = 'bandpass') {
    if (!this.ready) return;
    const ctx = this.ctx!, t = ctx.currentTime + at;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.02, dur * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.out!);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.05);
  }

  /** a bell: a few inharmonic partials */
  private bell(freq: number, at: number, dur: number, gain: number) {
    this.tone(freq, at, dur, gain, 'sine', { wet: 0.5 });
    this.tone(freq * 2.01, at, dur * 0.6, gain * 0.35, 'sine', { wet: 0.4 });
    this.tone(freq * 3.02, at, dur * 0.35, gain * 0.16, 'triangle');
  }

  // ---- the vocabulary ----
  /** foil crackle while he drags the tear */
  crinkle(strength = 1) {
    this.noise(0, 0.035 + Math.random() * 0.03, 0.1 * strength, 3500 + Math.random() * 4500, 2500 + Math.random() * 3000, 3, 'bandpass');
  }
  rip() {
    this.noise(0, 0.32, 0.35, 1200, 6500, 0.8);
    this.noise(0.05, 0.4, 0.16, 5000, 900, 0.7, 'highpass');
    this.tone(160, 0.02, 0.25, 0.16, 'sine', { to: 60 });
  }
  whoosh(up = true) {
    this.noise(0, 0.22, 0.1, up ? 500 : 2600, up ? 2600 : 500, 1.2);
  }
  deal() {
    this.noise(0, 0.07, 0.12, 2200, 900, 1.5);
  }
  flip() {
    this.noise(0, 0.13, 0.1, 900, 2800, 1.4);
    this.tone(520, 0.09, 0.06, 0.05, 'triangle');
  }
  /** grows with the tier: 1 is a tick, 5 shakes the room */
  reveal(tier: number) {
    const D = 293.66; // D4; everything is in D so sounds never clash
    if (tier <= 1) return this.tone(D * 2, 0, 0.12, 0.05, 'triangle');
    if (tier === 2) return this.bell(D * 2, 0, 0.7, 0.1);
    if (tier === 3) {
      this.bell(D * 2, 0, 0.9, 0.12);
      this.bell(D * 3, 0.1, 1.1, 0.12);
      this.noise(0, 0.4, 0.06, 3000, 9000, 2);
      return;
    }
    if (tier === 4) {
      [1, 1.5, 2, 2.5, 3].forEach((m, i) => this.bell(D * 2 * m, i * 0.075, 1.4, 0.11));
      this.tone(D / 2, 0, 1.2, 0.2, 'sine', { wet: 0.3 });
      this.noise(0, 0.7, 0.08, 2000, 10000, 1.5);
      return;
    }
    // legendary: a struck chord over a deep swell, then a rising run
    this.tone(D / 4, 0, 2.6, 0.34, 'sine', { attack: 0.02 });
    this.tone(D / 2, 0, 2.2, 0.2, 'triangle', { wet: 0.3 });
    for (const m of [1, 1.25, 1.5, 2, 2.5, 3]) {
      this.tone(D * m, 0, 2.4, 0.07, 'sawtooth', { wet: 0.5, attack: 0.03 });
      this.tone(D * m * 1.006, 0, 2.4, 0.05, 'sawtooth', { attack: 0.03 });
    }
    [2, 2.5, 3, 4, 5, 6, 8].forEach((m, i) => this.bell(D * m, 0.25 + i * 0.09, 1.8, 0.1));
    this.noise(0, 1.3, 0.14, 1500, 12000, 1);
    this.noise(0, 0.5, 0.3, 200, 60, 0.7, 'lowpass');
  }
  /** the swell while a legendary gathers itself */
  charge(dur: number, tier: number) {
    this.tone(55, 0, dur, tier === 5 ? 0.3 : 0.16, 'sine', { to: tier === 5 ? 180 : 110, attack: dur * 0.7 });
    this.noise(0, dur, tier === 5 ? 0.1 : 0.05, 300, 5000, 2);
  }
  merge() {
    this.tone(196, 0, 0.12, 0.2, 'sine', { to: 150 });
    this.bell(587.33, 0.03, 0.5, 0.12);
    this.bell(880, 0.11, 0.7, 0.12);
  }
  close() {
    this.noise(0, 0.5, 0.2, 2600, 300, 0.9);
    this.tone(140, 0, 0.3, 0.14, 'sine', { to: 70 });
  }
  sendBack() {
    this.tone(440, 0, 0.12, 0.12, 'triangle');
    this.tone(659.25, 0.1, 0.2, 0.12, 'triangle', { wet: 0.4 });
    this.noise(0.05, 0.25, 0.07, 700, 2800, 1.3);
  }
  refuse() {
    this.tone(180, 0, 0.09, 0.14, 'square', { to: 150 });
    this.tone(150, 0.1, 0.12, 0.14, 'square', { to: 120 });
  }
  undo() {
    this.tone(660, 0, 0.1, 0.08, 'triangle', { to: 440 });
  }
  tap() {
    this.tone(700, 0, 0.04, 0.05, 'triangle');
  }
  /** all sent: day breaks */
  dawn() {
    const D = 146.83;
    [1, 1.5, 2, 2.5, 3, 4].forEach((m, i) => {
      this.tone(D * m, i * 0.22, 4 - i * 0.3, 0.09, 'sine', { wet: 0.6, attack: 0.4 });
      this.bell(D * m * 2, 0.6 + i * 0.22, 2.2, 0.06);
    });
  }
}

export function buzz(pattern: number | number[]) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* not supported, or blocked in a frame */
  }
}
