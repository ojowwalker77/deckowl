// Trimmed mono CC0 samples. Kenney's Casino Audio (card and chip sounds)
// https://opengameart.org/node/12742 and Luckius' Paper Crushed 1 (crinkle)
// https://opengameart.org/content/various-paper-sound-effects
const clips = import.meta.glob<string>('./foley/*.wav', {
  eager: true, query: '?inline', import: 'default',
});

export class Sfx {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private buffers = new Map<string, Promise<AudioBuffer | null>>();
  private lastCrinkle = -1;
  muted = false;

  unlock() {
    if (this.muted) return;
    try {
      if (!this.ctx) {
        const ctx = new AudioContext();
        this.ctx = ctx;
        this.out = ctx.createGain();
        this.out.gain.value = .65;
        this.out.connect(ctx.createDynamicsCompressor()).connect(ctx.destination);
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
    } catch {
      this.ctx = null;
    }
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.out && this.ctx) this.out.gain.setTargetAtTime(m ? 0 : .65, this.ctx.currentTime, .012);
  }

  // Decode only on first use. Keep the requested onset even for stacked hits.
  private play(name: string, volume: number, rate = 1, delay = 0, length?: number) {
    const ctx = this.ctx, out = this.out;
    if (this.muted || !ctx || !out) return;
    const at = ctx.currentTime + delay;
    let clip = this.buffers.get(name);
    if (!clip) {
      const url = clips['./foley/' + name + '.wav'];
      const bytes = Uint8Array.from(atob(url.split(',')[1]), c => c.charCodeAt(0));
      clip = ctx.decodeAudioData(bytes.buffer).catch(() => null);
      this.buffers.set(name, clip);
    }
    void clip.then(buffer => {
      if (!buffer || this.muted || ctx.currentTime - at > .18) return;
      const start = Math.max(at, ctx.currentTime);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = rate;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(volume, start);
      if (length) {
        gain.gain.setValueAtTime(volume, start + length * .65);
        gain.gain.linearRampToValueAtTime(0, start + length);
      }
      source.connect(gain).connect(out);
      source.start(start);
      if (length) source.stop(start + length);
    });
  }

  crinkle(strength = 1) {
    if (!this.ctx || this.ctx.currentTime - this.lastCrinkle < .095) return;
    this.lastCrinkle = this.ctx.currentTime;
    this.play('crinkle', .38 * strength, .86 + Math.random() * .32);
  }
  rip() { this.play('cards-pack-open-1', .91, 1.12); }
  whoosh(up = true) { this.play('cards-pack-take-out-2', .52, up ? 1.05 : .88); }
  deal() { this.play('card-slide-6', .76, .96 + Math.random() * .1); }
  flip() { this.play('card-slide-2', .6, 1.12); }
  reveal(tier: number) {
    this.play('card-place-1', .65, 1.13 - tier * .055);
    if (tier >= 3) this.play('chips-stack-2', .5, 1.08, .105);
    if (tier === 5) this.play('card-fan-1', .34, .93, .2);
  }
  charge(dur: number, tier: number) { this.play('card-shuffle', .48, tier === 5 ? .9 : 1.12, 0, dur); }
  merge() { this.play('card-place-3', .93); this.play('chip-lay-1', .42, 1.13, .12); }
  close() { this.play('card-shove-2', .95, .83); }
  sendBack() { this.play('card-fan-1', .56, 1.25); }
  refuse() { this.play('chip-lay-1', .46, .72); this.play('chip-lay-1', .38, .68, .1); }
  undo() { this.play('card-slide-2', .56, .84); }
  tap() { this.play('chip-lay-1', .32, 1.18); }
  dawn() { this.play('card-shuffle', .63); this.play('card-place-3', .82, .9, 2.95); }
}

export function buzz(pattern: number | number[]) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* not supported, or blocked in a frame */
  }
}
