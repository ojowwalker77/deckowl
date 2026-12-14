// Small tween runner. Every tween is stepped by the render loop, so motion
// and drawing never disagree.
export type Ease = (t: number) => number;
export const ease = {
  linear: (t: number) => t,
  out: (t: number) => 1 - Math.pow(1 - t, 3),
  outQuart: (t: number) => 1 - Math.pow(1 - t, 4),
  in: (t: number) => t * t * t,
  inOut: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  back: (t: number) => 1 + 2.4 * Math.pow(t - 1, 3) + 1.4 * Math.pow(t - 1, 2),
};

interface Tween {
  owner: object;
  step: (t: number) => void;
  t: number;
  dur: number;
  delay: number;
  ease: Ease;
  done: () => void;
}

const live: Tween[] = [];
let timeScale = 1;
export const setTimeScale = (s: number) => (timeScale = s);

/** Runs step(0..1) over dur seconds. Tweens with the same owner can be cancelled together. */
export function run(owner: object, dur: number, step: (t: number) => void, o: { ease?: Ease; delay?: number } = {}): Promise<void> {
  return new Promise((done) => {
    if (dur <= 0 && !o.delay) {
      step(1);
      done();
      return;
    }
    live.push({ owner, step, t: 0, dur: Math.max(dur, 1e-4), delay: o.delay ?? 0, ease: o.ease ?? ease.out, done });
  });
}

/** Moves numeric fields of obj to the given values. */
export function to<T extends object>(obj: T, target: Partial<Record<keyof T, number>>, dur: number, o: { ease?: Ease; delay?: number; owner?: object } = {}): Promise<void> {
  let from: Record<string, number> | null = null;
  const rec = obj as Record<string, number>;
  return run(o.owner ?? obj, dur, (t) => {
    from ??= Object.fromEntries(Object.keys(target).map((k) => [k, rec[k]]));
    for (const k of Object.keys(target)) rec[k] = from[k] + ((target as Record<string, number>)[k] - from[k]) * t;
  }, o);
}

export const wait = (owner: object, s: number): Promise<void> => run(owner, s, () => {}, { ease: ease.linear });

/** Stops an owner's tweens where they are. Their promises never resolve. */
export function cancel(owner: object) {
  for (let i = live.length - 1; i >= 0; i--) if (live[i].owner === owner) live.splice(i, 1);
}

export function tick(dt: number) {
  dt *= timeScale;
  for (const tw of [...live]) {
    if (tw.delay > 0) {
      tw.delay -= dt;
      if (tw.delay > 0) continue;
      tw.t = -tw.delay;
    } else tw.t += dt;
    const k = Math.min(1, tw.t / tw.dur);
    tw.step(tw.ease(k));
    if (k >= 1) {
      const i = live.indexOf(tw);
      if (i >= 0) live.splice(i, 1);
      tw.done();
    }
  }
}
