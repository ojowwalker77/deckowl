import * as THREE from 'three';
import { cancel, ease, run, to, wait } from './anim';
import { buzz, type Sfx } from './audio/sfx';
import { CardView, CARD_H, CARD_W, pose, type Pose } from './gl/card';
import { paintBack } from './gl/face';
import { PackView, PH, PW } from './gl/pack';
import type { Stage } from './gl/stage';
import { decisionsPayload, decisionsText, type Store } from './state/store';
import { ACTION_COLOR, hex, projectLook, TIER, type RGB } from './theme';
import type { Action, PR } from './types';
import { Hud, type Phase } from './ui/hud';

type CardState = 'none' | 'arriving' | 'facedown' | 'revealing' | 'ready';

const PACK_S = 0.8;
const BASE_MOOD: RGB = [0.75, 0.36, 0.22];
const STACK = 3;
const stackPose = (i: number): Pose =>
  pose({ x: (i % 2 ? -1 : 1) * 0.014 * i, y: -0.034 * i, z: -0.06 * i, rz: (i % 2 ? 1 : -1) * 0.022 * i, ry: Math.PI, s: 1 - 0.018 * i });

interface Room {
  canSendToClaudeSession?: () => Promise<string>;
  sendToClaudeSession: (data: unknown, opts?: unknown) => Promise<unknown>;
}

/** Delivers sent decisions. Resolves once they are safely stored. */
export type Sender = (pending: { pr: PR; decision: import('./types').Decision }[]) => Promise<void>;

interface Drag {
  id: number;
  kind: 'pack' | 'card';
  x: number; y: number;
  dx: number; dy: number;
  vx: number; vy: number;
  lx: number; ly: number; lt: number;
  moved: boolean;
  lastCrinkle: number;
}

/** Turns what he does into what the store records and what the stage shows. */
export class Game {
  readonly hud: Hud;
  private packs = new Map<string, PackView>();
  private cur: CardView;
  private ghost: CardView;
  private stack: CardView[] = [];
  private thumbCard: CardView;
  private thumbScene = new THREE.Scene();
  private thumbCam = new THREE.OrthographicCamera(-CARD_W / 2, CARD_W / 2, CARD_H / 2, -CARD_H / 2, 0.1, 20);
  private thumbRT = new THREE.WebGLRenderTarget(220, 308);
  private thumbs = new Map<string, string>();
  private phase: Phase = 'sealed';
  private cardState: CardState = 'none';
  private drag: Drag | null = null;
  private hover = { x: 0, y: 0, on: false };
  private gyro = { x: 0, y: 0, on: false };
  private fx = { rays: 0, ring: 0, flash: 0, dim: 0, dawn: 0, pool: 1 };
  private mood: RGB = [...BASE_MOOD];
  private legend = false;
  private emberClock = 0;
  private room: Room | null = null;
  private raysOwner = {};
  private ringOwner = {};
  private epoch = 0; // bumps whenever the scene is rebuilt, so stale animations stop
  reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(private stage: Stage, private store: Store, private sfx: Sfx, root: HTMLElement, private sender: Sender | null = null) {
    CardView.setBack(paintBack(), stage.renderer);
    const mk = () => {
      const c = new CardView(stage.renderer, stage.light);
      stage.scene.add(c.group);
      return c;
    };
    for (let i = 0; i < STACK; i++) this.stack.push(mk());
    this.cur = mk();
    this.ghost = mk();
    this.thumbCard = new CardView(stage.renderer, stage.light);
    this.thumbScene.add(this.thumbCard.mesh);
    this.thumbCam.position.z = 5;
    for (const p of store.deck.projects) {
      const pack = new PackView(stage.renderer, stage.light, p.id);
      stage.scene.add(pack.group);
      this.packs.set(p.id, pack);
    }

    this.hud = new Hud(root, store, {
      tab: (id) => this.setProject(id),
      act: (a) => this.act(a),
      undo: () => this.undo(),
      openPack: () => this.openPack(),
      reveal: () => this.reveal(),
      sendBack: (key, note) => this.cur.pr?.key === key && this.decide('changes', note),
      reopen: (key) => this.reopen(key),
      review: () => this.hud.openReview(),
      send: () => this.send(),
      copy: () => this.copy(),
      mute: () => {
        sfx.setMuted(!sfx.muted);
        if (!sfx.muted) {
          sfx.unlock();
          sfx.tap();
        }
        try {
          localStorage.setItem('deckowl-muted', sfx.muted ? '1' : '');
        } catch { /* not saved, still works */ }
        return sfx.muted;
      },
      playAgain: () => {
        store.reset();
        this.thumbs.clear();
        
        this.hud.hideDawn();
        this.sync();
      },
      thumb: (pr) => this.thumb(pr),
    });

    this.bindInput();
    stage.onFrame((dt, time) => this.frame(dt, time));
    this.fit();
    addEventListener('resize', () => this.fit());
    new ResizeObserver(() => this.fit()).observe(root);
    this.sync();
    this.connect();
  }

  private fit() {
    const r = this.hud.midRect();
    this.stage.setArea({ x: r.left, y: r.top + 4, w: r.width, h: Math.max(160, r.height - 8) }, innerWidth, innerHeight);
  }

  // ------------------------------------------------------------------ state → scene
  private get project() {
    return this.store.project;
  }
  private name(id: string) {
    return this.store.deck.projects.find((p) => p.id === id)?.name ?? id;
  }
  private hudUpdate() {
    this.hud.update({
      phase: this.phase,
      card: this.phase === 'cards' ? this.cur.pr : null,
      ready: this.cardState === 'ready',
      waiting: this.cardState === 'facedown',
    });
  }

  /** Rebuild the scene from the store. Used on load, on a tab change and after undo. */
  sync() {
    this.epoch++;
    const { store } = this;
    for (const c of [this.cur, this.ghost, ...this.stack]) {
      cancel(c);
      cancel(c.p);
      c.group.visible = false;
      c.resetFx();
    }
    for (const p of this.packs.values()) {
      cancel(p);
      cancel(p.p);
      p.group.visible = false;
    }
    cancel(this);
    cancel(this.raysOwner);
    cancel(this.ringOwner);
    cancel(this.fx);
    this.legend = false;
    this.fx.rays = this.fx.ring = this.fx.flash = this.fx.dim = 0;
    this.drag = null;
    this.cardState = 'none';
    this.hud.hideSummary();
    this.edge(null);
    if (store.allSent()) {
      this.phase = 'dawn';
      this.fx.dawn = 1;
      this.fx.pool = 0;
      this.hud.showDawn(store.deck.prs.length);
      this.hudUpdate();
      return;
    }
    this.hud.hideDawn();
    this.fx.dawn = 0;
    this.fx.pool = 1;
    const queue = store.queue(this.project);
    if (!queue.length) {
      this.phase = 'done';
      this.fx.pool = 0.4;
      this.hud.showSummary(this.project);
    } else if (!store.opened.has(this.project)) {
      this.phase = 'sealed';
      const pack = this.packs.get(this.project)!;
      pack.reset();
      pack.label(this.name(this.project), queue.length, store.deck.sample);
      pack.group.visible = true;
      pack.setOrder(50);
      pack.p = pose({ s: PACK_S * 0.9, y: -0.25 });
      pack.fade = 0;
      to(pack.p, { s: PACK_S, y: 0 }, this.reduced ? 0 : 0.5, { ease: ease.back });
      to(pack, { fade: 1 }, this.reduced ? 0 : 0.3);
      const look = projectLook(this.project);
      this.mood = hex(look.foil[1]);
    } else {
      this.phase = 'cards';
      this.restack(queue.length - 1, true);
      this.present(queue[0], 'rise');
    }
    this.hudUpdate();
  }

  private setProject(id: string) {
    if (id === this.project || this.phase === 'opening') return;
    this.sfx.unlock();
    this.sfx.tap();
    this.store.setProject(id);
    this.sync();
  }

  /** Show `n` face-down cards behind the one in hand. */
  private restack(n: number, instant = false) {
    this.stack.forEach((c, i) => {
      const show = i < Math.min(n, STACK);
      if (show && !c.group.visible) {
        c.setBlank();
        c.p = stackPose(i + 1);
        c.u.uFade.value = instant ? 1 : 0;
        if (!instant) to(c.u.uFade, { value: 1 }, 0.25, { owner: c });
      }
      c.group.visible = show;
      c.setOrder(20 - i * 4);
    });
  }

  // ------------------------------------------------------------------ the pack
  private async openPack(from = 0) {
    if (this.phase !== 'sealed') return;
    const pack = this.packs.get(this.project)!;
    const epoch = this.epoch;
    const R = this.reduced;
    this.phase = 'opening';
    this.hudUpdate();
    this.sfx.unlock();
    this.askMotion();
    pack.tear = Math.max(pack.tear, from);
    this.sfx.rip();
    buzz([10, 30, 20]);
    await to(pack, { tear: 1 }, R ? 0 : 0.3 * (1 - pack.tear) + 0.05, { ease: ease.inOut });
    if (epoch !== this.epoch) return;
    this.store.open(this.project);

    // the strip goes, light spills out
    const look = projectLook(this.project);
    const c2 = hex(look.foil[2]);
    to(pack, { fly: 1 }, R ? 0 : 0.6, { ease: ease.in });
    to(pack, { glow: 1 }, 0.2);
    this.fx.flash = R ? 0 : 0.22;
    to(this.fx, { flash: 0 }, 0.5, { owner: this.fx });
    this.rayColor(mix(c2, [1, 0.95, 0.8], 0.5));
    this.fx.rays = R ? 0 : 0.7;
    to(this.fx, { rays: 0 }, 1.4, { owner: this.raysOwner });
    if (!R) {
      const top = (PH / 2 - 0.22) * PACK_S;
      for (let i = 0; i < 46; i++) {
        this.stage.particles.emit({
          x: (Math.random() - 0.5) * PW * PACK_S * 0.9, y: top, vx: (Math.random() - 0.5) * 2.4, vy: 2 + Math.random() * 3.2,
          vz: Math.random(), life: 0.9 + Math.random() * 0.8, size: 0.05 + Math.random() * 0.09,
          color: Math.random() < 0.5 ? c2 : hex(look.foil[1]), drag: 1.6, delay: Math.random() * 0.15,
        });
      }
    }

    // the cards come up out of the wrapper
    const queue = this.store.queue(this.project);
    this.restack(queue.length - 1, true);
    const cards = [this.cur, ...this.stack.filter((c) => c.group.visible)];
    this.cur.setBlank();
    this.cur.group.visible = true;
    this.cur.setOrder(30);
    cards.forEach((c, i) => {
      c.p = pose({ ...stackPose(i), y: -0.12 - 0.01 * i, s: 0.84 });
    });
    pack.setOrder(60);
    this.sfx.whoosh(true);
    const rise = R ? 0 : 0.55;
    cards.forEach((c, i) => to(c.p, { y: 0.34 - 0.012 * i }, rise, { ease: ease.out, delay: 0.1 + i * 0.03 }));
    to(pack.p, { y: -0.5 }, rise, { ease: ease.inOut, delay: 0.1 });
    await wait(this, rise + 0.12);
    if (epoch !== this.epoch) return;
    to(pack.p, { y: -3.2, rz: 0.15 * pack.dir }, R ? 0 : 0.45, { ease: ease.in });
    to(pack, { fade: 0 }, R ? 0 : 0.4, { delay: 0.1 });
    cards.forEach((c, i) => {
      const home = stackPose(i);
      to(c.p, { x: home.x, y: home.y, z: home.z, s: home.s, rz: home.rz }, R ? 0 : 0.4, { ease: ease.out });
    });
    await wait(this, R ? 0 : 0.36);
    if (epoch !== this.epoch) return;
    pack.group.visible = false;
    this.phase = 'cards';
    this.present(queue[0], 'top');
  }

  // ------------------------------------------------------------------ one card at a time
  private present(pr: PR, how: 'deal' | 'rise' | 'top') {
    const c = this.cur;
    cancel(c);
    cancel(c.p);
    c.setCard(pr, this.name(pr.project));
    c.group.visible = true;
    c.setOrder(30);
    this.cardState = 'arriving';
    this.setMood(this.store.seen.has(pr.key) ? hex(TIER[pr.rank].accent) : BASE_MOOD);
    const R = this.reduced;
    const seen = this.store.seen.has(pr.key);
    const epoch = this.epoch;
    if (how === 'deal') {
      c.p = stackPose(1);
      this.sfx.deal();
    } else if (how === 'rise') {
      c.p = pose({ ry: Math.PI, y: -0.3, s: 0.9 });
      c.u.uFade.value = 0;
      to(c.u.uFade, { value: 1 }, R ? 0 : 0.25, { owner: c });
    } else c.p = stackPose(0);
    this.restack(this.store.queue(this.project).length - 1, how !== 'deal');
    this.hudUpdate();
    const arrive = to(c.p, { x: 0, y: 0, z: 0, rz: 0, s: 1 }, R ? 0 : how === 'top' ? 0.12 : 0.26, { ease: ease.out });
    if (seen) {
      // he has met this one already: no ceremony
      to(c.p, { ry: 0 }, R ? 0 : 0.3, { ease: ease.inOut }).then(() => {
        if (epoch !== this.epoch || c !== this.cur) return;
        c.u.uFoil.value = 1;
        this.becomeReady(pr);
      });
    } else if (pr.rank <= 2) {
      void arrive.then(() => {
        if (epoch === this.epoch && c === this.cur) void this.reveal();
      });
    } else {
      void arrive.then(() => {
        if (epoch !== this.epoch || c !== this.cur) return;
        this.cardState = 'facedown';
        c.u.uHintColor.value.set(1, 0.93, 0.8);
        to(c.u.uHint, { value: 1 }, 0.4, { owner: c });
        this.hudUpdate();
        this.hud.say('This card glows. Tap to turn it over.');
      });
    }
  }

  private becomeReady(pr: PR) {
    this.store.see(pr.key);
    this.cardState = 'ready';
    this.setMood(hex(TIER[pr.rank].accent));
    if (pr.rank === 5) this.setLegend(true);
    this.hudUpdate();
    window.setTimeout(() => this.thumb(pr), 1200);
  }

  /** Turn the card over. The better the card, the more the room reacts. */
  private async reveal() {
    const c = this.cur, pr = c.pr;
    if (!pr || this.phase !== 'cards' || (this.cardState !== 'facedown' && this.cardState !== 'arriving')) return;
    const tier = pr.rank, T = TIER[tier], col = hex(T.accent), R = this.reduced, epoch = this.epoch;
    const stale = () => epoch !== this.epoch || c !== this.cur;
    this.cardState = 'revealing';
    this.hudUpdate();
    this.sfx.unlock();

    if (tier >= 3 && !R) {
      // it gathers itself first, and the glow takes the tier's colour
      const hold = [0, 0, 0, 0.3, 0.6, 1.2][tier];
      if (tier >= 4) this.sfx.charge(hold, tier);
      buzz(tier === 5 ? [20, 60, 20, 60, 30, 60, 40] : tier === 4 ? [15, 50, 25] : 12);
      to(c.p, { z: 0.1 + 0.05 * tier, y: 0.03 }, hold, { ease: ease.out });
      to(c.u.uHint, { value: 1.6 + 0.5 * (tier - 3) }, hold, { owner: c, ease: ease.in });
      const from = c.u.uHintColor.value.clone();
      run(c, hold, (t) => {
        c.u.uHintColor.value.set(from.x + (col[0] - from.x) * t, from.y + (col[1] - from.y) * t, from.z + (col[2] - from.z) * t);
        c.p.rz = Math.sin(this.stage.time * 70) * 0.006 * (tier - 2) * t;
        c.p.x = Math.sin(this.stage.time * 53) * 0.004 * (tier - 2) * t;
      }, { ease: ease.in });
      to(this.fx, { dim: 0.25 * (tier - 2) }, hold, { owner: this.fx });
      if (tier === 5) {
        this.rayColor(col);
        to(this.fx, { rays: 0.3 }, hold, { owner: this.raysOwner, ease: ease.in });
      }
      await wait(c, hold);
      if (stale()) return;
      c.p.rz = c.p.x = 0;
    }

    const flip = R ? 0.01 : [0, 0.32, 0.4, 0.5, 0.7, 0.95][tier];
    const spins = R ? 0 : [0, 0, 0, 0, 1, 2][tier];
    c.p.ry = Math.PI + spins * Math.PI * 2;
    this.sfx.flip();
    const turning = to(c.p, { ry: 0 }, flip, { ease: tier >= 4 ? ease.outQuart : ease.inOut });
    await wait(c, flip * (tier >= 4 ? 0.3 : 0.5));
    if (stale()) return;

    // the moment itself
    this.sfx.reveal(tier);
    this.setMood(col);
    c.u.uHint.value = 0;
    to(this.fx, { dim: 0 }, 0.4, { owner: this.fx });
    const P = this.stage.particles;
    if (tier >= 2) {
      c.u.uSweep.value = 0.001;
      to(c.u.uSweep, { value: 1 }, R ? 0 : 0.75, { owner: c, delay: flip * 0.5 });
    }
    if (!R) {
      if (tier === 2) P.burst(0, 0, 12, col, { speed: 1.6, life: 0.7, size: 0.06 });
      if (tier >= 3) {
        c.u.uFlash.value = 0.25 + 0.2 * (tier - 3);
        to(c.u.uFlash, { value: 0 }, 0.5, { owner: c });
        this.rayColor(col);
        this.fx.ring = 0.001;
        to(this.fx, { ring: 1 }, 0.8 + 0.15 * tier, { owner: this.ringOwner, ease: ease.out });
        cancel(this.raysOwner);
        this.fx.rays = [0, 0, 0, 0.55, 0.85, 1.15][tier];
        to(this.fx, { rays: tier === 5 ? 0.3 : 0 }, [0, 0, 0, 1.1, 1.9, 2.6][tier], { owner: this.raysOwner, ease: ease.inOut });
        P.burst(0, 0, [0, 0, 0, 50, 110, 180][tier], col, { speed: 2.6 + tier * 0.5, life: 0.8 + tier * 0.12, size: 0.05, white: 0.2 });
        this.hud.banner(T.label, T.accent);
        buzz(tier === 5 ? [60, 40, 140] : tier === 4 ? [30, 30, 60] : 22);
      }
      if (tier >= 4) this.stage.shake = tier === 5 ? 0.09 : 0.035;
      if (tier === 5) {
        this.fx.flash = 0.75;
        to(this.fx, { flash: 0 }, 0.7, { owner: this.fx });
        // a fountain, a beat later
        for (let i = 0; i < 90; i++) {
          P.emit({
            x: (Math.random() - 0.5) * 0.6, y: -0.3, vx: (Math.random() - 0.5) * 3.4, vy: 3.5 + Math.random() * 3.5, vz: Math.random() * 1.5,
            life: 1.2 + Math.random() * 1, size: 0.03 + Math.random() * 0.05, color: Math.random() < 0.25 ? [1, 1, 0.92] : col, drag: 1.2, delay: 0.15 + Math.random() * 0.5,
          });
        }
      }
    } else if (tier >= 3) this.hud.banner(T.label, T.accent);

    await turning;
    if (stale()) return;
    to(c.p, { z: 0, y: 0 }, R ? 0 : 0.4, { ease: ease.back });
    to(c.u.uFoil, { value: 1 }, 0.6, { owner: c });
    this.becomeReady(pr);
    this.hud.say(`${T.label}. Number ${pr.number}: ${pr.title}`);
  }

  // ------------------------------------------------------------------ deciding
  private act(action: Action) {
    this.sfx.unlock();
    if (this.cardState !== 'ready' || !this.cur.pr) return;
    if (action === 'changes') {
      this.hud.openChanges(this.cur.pr);
      return;
    }
    this.decide(action);
  }

  private refuse() {
    const c = this.cur;
    this.sfx.refuse();
    buzz([30, 40, 30]);
    this.hud.toast(c.pr?.checks === 'running' ? "Checks are still running. It can't merge yet." : "Its checks failed. It can't merge.");
    cancel(c.p);
    run(c.p, 0.4, (t) => {
      c.p.x = Math.sin(t * Math.PI * 5) * 0.05 * (1 - t);
      c.p.y = 0;
      c.p.rz = 0;
    }, { ease: ease.linear });
  }

  private decide(action: Action, note = '') {
    const c = this.cur, pr = c.pr;
    if (this.cardState !== 'ready' || !pr) return;
    if (action === 'merge' && !this.store.canMerge(pr)) return this.refuse();
    if (!this.store.decide(pr.key, action, note)) return;
    // the card leaves on its own slab so the next can arrive at once
    this.ghost.group.visible = false;
    cancel(this.ghost);
    cancel(this.ghost.p);
    [this.cur, this.ghost] = [this.ghost, this.cur];
    this.cardState = 'none';
    this.setLegend(false);
    this.edge(null);
    this.leave(c, action);
    this.hud.say(`Number ${pr.number}: ${action === 'merge' ? 'to merge' : action === 'close' ? 'to close' : 'sent back'}.`);
    const queue = this.store.queue(this.project);
    if (queue.length) this.present(queue[0], 'deal');
    else this.finishPack();
  }

  private leave(c: CardView, action: Action) {
    const R = this.reduced, P = this.stage.particles, reach = this.stage.reach;
    const col = hex(ACTION_COLOR[action]);
    cancel(c.p);
    c.setOrder(40);
    const gone = () => (c.group.visible = false);
    c.u.uEdgeColor.value.set(...col);
    c.u.uEdge.value = 1;
    if (R) return gone();
    if (action === 'merge') {
      this.sfx.merge();
      buzz(14);
      c.u.uTint.value.set(...col);
      c.u.uTintAmt.value = 0.35;
      to(c.u.uTintAmt, { value: 0 }, 0.3, { owner: c });
      P.burst(c.p.x, c.p.y, 36, col, { speed: 2.2, life: 0.7, size: 0.07 });
      for (let i = 0; i < 22; i++) P.emit({ x: c.p.x + 0.3, y: c.p.y + (Math.random() - 0.5) * 1.2, vx: 2 + Math.random() * 4, vy: (Math.random() - 0.5) * 0.6, life: 0.5 + Math.random() * 0.4, size: 0.05 + Math.random() * 0.06, color: col, drag: 1, delay: Math.random() * 0.12 });
      void to(c.p, { x: reach.right + 0.9, y: c.p.y + 0.12, rz: -0.32, z: 0.2 }, 0.34, { ease: ease.in }).then(gone);
      to(c, { tiltY: 0.7 }, 0.34, { owner: c });
    } else if (action === 'close') {
      this.sfx.close();
      buzz(22);
      to(c.u.uBurn, { value: 1 }, 0.62, { owner: c, ease: ease.linear }).then(gone);
      to(c.p, { x: c.p.x - 0.22, y: c.p.y - 0.06, rz: 0.1, z: -0.1 }, 0.62, { ease: ease.out });
      for (let i = 0; i < 50; i++) P.emit({ x: c.p.x + (Math.random() - 0.5) * 0.9, y: c.p.y + (Math.random() - 0.5) * 1.2, vx: (Math.random() - 0.5) * 0.8, vy: 0.6 + Math.random() * 1.6, life: 0.7 + Math.random() * 0.7, size: 0.04 + Math.random() * 0.06, color: Math.random() < 0.6 ? [1, 0.5, 0.12] : col, drag: 0.4, delay: 0.1 + Math.random() * 0.4 });
    } else {
      this.sfx.sendBack();
      buzz([10, 40, 10]);
      P.burst(c.p.x, c.p.y, 24, col, { speed: 1.8, life: 0.6, size: 0.06, up: 1.5 });
      void to(c.p, { y: reach.up + 1.1, s: 0.55, rz: 0.25, z: -0.5 }, 0.4, { ease: ease.in }).then(gone);
      to(c, { tiltX: -1.1 }, 0.4, { owner: c });
    }
  }

  private finishPack() {
    this.restack(0);
    this.phase = 'done';
    this.setMood(BASE_MOOD);
    this.hudUpdate();
    const epoch = this.epoch;
    window.setTimeout(() => {
      if (epoch !== this.epoch) return;
      to(this.fx, { pool: 0.4 }, 0.4, { owner: this.fx });
      this.hud.showSummary(this.project);
      this.hud.say(`${this.name(this.project)} pack decided.`);
    }, this.reduced ? 0 : 480);
  }

  private undo() {
    if (this.phase === 'opening') return;
    const pr = this.store.undo();
    if (!pr) return;
    this.sfx.unlock();
    this.sfx.undo();
    this.hud.closeSheet();
    this.sync();
    this.hud.toast(`#${pr.number} is back in your hand`);
  }

  private reopen(key: string) {
    if (!this.store.reopen(key)) return this.hud.toast('Already sent.');
    this.sfx.unlock();
    this.sfx.deal();
    this.sync();
  }

  // ------------------------------------------------------------------ sending
  private connect() {
    const use = (window as unknown as { claude?: { use?: (n: string) => Promise<unknown> } }).claude?.use;
    if (!use) return;
    void use('room').then(async (r) => {
      const room = r as Room | null;
      if (!room?.sendToClaudeSession) return;
      this.room = room;
      const can = await room.canSendToClaudeSession?.().catch(() => 'off');
      this.hud.canSendToClaude = can === 'available';
    }, () => {});
  }

  private copy(): Promise<boolean> {
    const text = decisionsText(this.store.deck, this.store.pending());
    return navigator.clipboard.writeText(text).then(() => true, () => false);
  }

  /** The only place anything leaves the page. */
  private send() {
    const { store } = this;
    const pending = store.pending();
    if (!pending.length) return;
    const done = () => {
      const n = pending.length;
      this.hud.closeSheet();
      store.markSent();
      if (store.allSent()) this.dawn(n);
      else {
        this.sync();
        this.hud.toast(`${n} sent`);
      }
    };
    if (store.deck.sample) return done(); // sample cards never leave the page
    const extra = this.room && this.hud.canSendToClaude
      ? this.room.sendToClaudeSession(decisionsPayload(store.deck, pending), { deliver: 'send' }).catch(() => {})
      : Promise.resolve();
    if (!this.sender) {
      if (!this.room || !this.hud.canSendToClaude) return this.hud.sendFailed();
      return void extra.then(done);
    }
    this.sender(pending).then(() => {
      void extra;
      done();
    }, () => this.hud.sendFailed());
  }

  private dawn(sent: number) {
    this.epoch++;
    this.phase = 'dawn';
    for (const c of [this.cur, this.ghost, ...this.stack]) c.group.visible = false;
    for (const p of this.packs.values()) p.group.visible = false;
    this.hud.hideSummary();
    this.hudUpdate();
    this.sfx.dawn();
    buzz([20, 80, 20, 80, 60]);
    to(this.fx, { dawn: 1, pool: 0 }, this.reduced ? 0 : 3.2, { owner: this.fx, ease: ease.inOut });
    this.hud.showDawn(sent);
    if (!this.reduced) {
      const reach = this.stage.reach;
      for (let i = 0; i < 90; i++) {
        this.stage.particles.emit({ x: (Math.random() - 0.5) * (reach.left + reach.right), y: -reach.down + Math.random() * 0.4, vx: (Math.random() - 0.5) * 0.3, vy: 0.5 + Math.random() * 1.2, life: 2.5 + Math.random() * 2.5, size: 0.04 + Math.random() * 0.06, color: [1, 0.8, 0.5], drag: 0.3, delay: 0.8 + Math.random() * 2.5 });
      }
    }
  }

  // ------------------------------------------------------------------ light
  /** The card's rim takes the colour of what letting go would do. */
  private edge(action: Action | null, strength = 0, blocked = false) {
    const u = this.cur.u;
    const col = blocked ? ([0.45, 0.4, 0.38] as RGB) : action ? hex(ACTION_COLOR[action]) : ([0, 0, 0] as RGB);
    u.uEdgeColor.value.set(...col);
    u.uEdge.value = action ? Math.min(1, strength) * (blocked ? 0.5 : 1) : 0;
    this.hud.lit(strength >= 1 && !blocked ? action : null);
  }
  private setMood(c: RGB) {
    this.mood = [...c] as RGB;
  }
  private rayColor(c: RGB) {
    this.stage.backdrop.u.uRayColor.value.set(c[0], c[1], c[2]);
  }
  private setLegend(on: boolean) {
    if (this.legend === on) return;
    this.legend = on;
    if (!on) {
      cancel(this.raysOwner);
      to(this.fx, { rays: 0 }, 0.5, { owner: this.raysOwner });
    }
  }

  private frame(dt: number, time: number) {
    const u = this.stage.backdrop.u;
    u.uRays.value = this.fx.rays;
    u.uRing.value = this.fx.ring;
    u.uFlash.value = this.fx.flash;
    u.uDim.value = this.fx.dim;
    u.uDawn.value = this.fx.dawn;
    u.uPool.value = this.fx.pool;
    const m = u.uMood.value as THREE.Vector3;
    const k = 1 - Math.pow(0.03, dt);
    m.set(m.x + (this.mood[0] - m.x) * k, m.y + (this.mood[1] - m.y) * k, m.z + (this.mood[2] - m.z) * k);

    // tilt: his finger first, then the phone, then a slow sway so foil is never dead
    const sway = this.reduced ? 0 : 1;
    let tx = Math.cos(time * 0.55) * 0.05 * sway, ty = Math.sin(time * 0.7) * 0.11 * sway;
    if (this.gyro.on) {
      tx += this.gyro.y * 0.35;
      ty += this.gyro.x * 0.45;
    }
    if (this.hover.on) {
      tx += this.hover.y * 0.22;
      ty += this.hover.x * 0.34;
    }
    const c = this.cur;
    if (this.drag?.kind === 'card' && this.drag.moved) {
      ty += THREE.MathUtils.clamp(c.p.x * 0.5, -0.5, 0.5);
      tx += THREE.MathUtils.clamp(-c.p.y * 0.4, -0.4, 0.4);
    }
    const ease2 = 1 - Math.pow(0.0015, dt);
    if (this.cardState !== 'none') {
      c.tiltX += (tx - c.tiltX) * ease2;
      c.tiltY += (ty - c.tiltY) * ease2;
    }
    for (const card of [this.cur, this.ghost, ...this.stack]) if (card.group.visible) card.update(time);
    for (const pack of this.packs.values()) {
      if (!pack.group.visible) continue;
      pack.tiltX += (tx * 0.8 - pack.tiltX) * ease2;
      pack.tiltY += (ty * 1.2 - pack.tiltY) * ease2;
      if (this.phase === 'sealed' && !this.drag && !this.reduced) pack.p.y = Math.sin(time * 1.3) * 0.012;
      pack.update(time);
    }

    // a legendary card keeps shedding light while it is in his hand
    if (this.legend && !this.reduced) {
      this.emberClock += dt;
      while (this.emberClock > 0.07) {
        this.emberClock -= 0.07;
        const side = Math.random() < 0.5 ? -1 : 1;
        this.stage.particles.emit({ x: side * (0.5 + Math.random() * 0.12), y: (Math.random() - 0.5) * 1.3, vx: side * Math.random() * 0.25, vy: 0.3 + Math.random() * 0.6, life: 1.2 + Math.random(), size: 0.035 + Math.random() * 0.05, color: [1, 0.78, 0.32], drag: 0.3 });
      }
    }
  }

  // ------------------------------------------------------------------ thumbnails for the summary
  private thumb(pr: PR): string {
    const cached = this.thumbs.get(pr.key);
    if (cached) return cached;
    const { renderer } = this.stage;
    const t = this.thumbCard;
    t.setCard(pr, this.name(pr.project));
    t.u.uFoil.value = 0.6;
    t.p = pose();
    t.tiltX = t.tiltY = 0;
    t.update(this.stage.time);
    t.mesh.updateMatrixWorld(true);
    const { width: w, height: h } = this.thumbRT;
    renderer.setRenderTarget(this.thumbRT);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(this.thumbScene, this.thumbCam);
    const px = new Uint8Array(w * h * 4);
    renderer.readRenderTargetPixels(this.thumbRT, 0, 0, w, h, px);
    renderer.setRenderTarget(null);
    renderer.setClearColor(0x0d090c, 1);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) img.data.set(px.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
    ctx.putImageData(img, 0, 0);
    const url = canvas.toDataURL('image/webp', 0.82);
    this.thumbs.set(pr.key, url);
    return url;
  }

  // ------------------------------------------------------------------ input
  private askMotion() {
    try {
      const D = window.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
      void D?.requestPermission?.().catch(() => {});
    } catch { /* tilt just stays on finger and sway */ }
  }

  private cardRect(view: { p: Pose }, w: number, h: number) {
    const { center, pxPerUnit } = this.stage;
    const hw = (w * view.p.s * pxPerUnit) / 2, hh = (h * view.p.s * pxPerUnit) / 2;
    const cx = center.x + view.p.x * pxPerUnit, cy = center.y - view.p.y * pxPerUnit;
    return { cx, cy, hw, hh, has: (x: number, y: number) => Math.abs(x - cx) <= hw && Math.abs(y - cy) <= hh };
  }

  private bindInput() {
    const el = this.stage.canvas;
    el.addEventListener('pointerdown', (e) => {
      if (e.button || this.drag) return;
      this.sfx.unlock();
      let kind: Drag['kind'] | null = null;
      if (this.phase === 'sealed') {
        const pack = this.packs.get(this.project)!;
        if (this.cardRect(pack, PW, PH).has(e.clientX, e.clientY)) kind = 'pack';
      } else if (this.phase === 'cards' && (this.cardState === 'ready' || this.cardState === 'facedown')) {
        if (this.cardRect(this.cur, CARD_W, CARD_H).has(e.clientX, e.clientY)) kind = 'card';
      }
      if (!kind) return;
      el.setPointerCapture?.(e.pointerId);
      const now = performance.now();
      this.drag = { id: e.pointerId, kind, x: e.clientX, y: e.clientY, dx: 0, dy: 0, vx: 0, vy: 0, lx: e.clientX, ly: e.clientY, lt: now, moved: false, lastCrinkle: 0 };
      if (kind === 'pack') to(this.packs.get(this.project)!, { press: 1 }, 0.12);
      if (kind === 'card') cancel(this.cur.p);
    });
    el.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d) {
        if (e.pointerType === 'mouse') {
          const r = this.cardRect({ p: pose() }, CARD_W, CARD_H);
          this.hover = { x: THREE.MathUtils.clamp((e.clientX - r.cx) / (r.hw * 1.6), -1, 1), y: THREE.MathUtils.clamp((e.clientY - r.cy) / (r.hh * 1.6), -1, 1), on: true };
        }
        return;
      }
      if (e.pointerId !== d.id) return;
      const now = performance.now(), dtm = Math.max(1, now - d.lt);
      d.vx = (e.clientX - d.lx) / dtm;
      d.vy = (e.clientY - d.ly) / dtm;
      d.lx = e.clientX; d.ly = e.clientY; d.lt = now;
      d.dx = e.clientX - d.x;
      d.dy = e.clientY - d.y;
      if (!d.moved && Math.hypot(d.dx, d.dy) > 8) d.moved = true;
      if (!d.moved) return;
      if (d.kind === 'pack') {
        const pack = this.packs.get(this.project)!;
        const w = PW * PACK_S * this.stage.pxPerUnit;
        if (pack.tear < 0.03) pack.dir = d.dx >= 0 ? 1 : -1;
        const prog = THREE.MathUtils.clamp((d.dx * pack.dir) / (w * 0.82), 0, 1);
        pack.tear = prog;
        pack.glow = prog * 0.6;
        if (Math.abs(prog - d.lastCrinkle) > 0.035) {
          d.lastCrinkle = prog;
          this.sfx.crinkle(0.6 + prog);
          buzz(4);
        }
        if (prog >= 0.98) {
          this.drag = null;
          void this.openPack(prog);
        }
        return;
      }
      if (this.cardState !== 'ready') return;
      const c = this.cur, pr = c.pr!;
      const { pxPerUnit } = this.stage;
      const blocked = d.dx > 0 && !this.store.canMerge(pr);
      const wx = (d.dx / pxPerUnit) * (blocked ? 0.22 : 1);
      const wy = (-d.dy / pxPerUnit) * (d.dy < 0 ? 1 : 0.25);
      c.p.x = wx;
      c.p.y = wy;
      c.p.rz = -wx * 0.16;
      c.p.z = 0.12;
      const sx = Math.abs(d.dx) / (CARD_W * pxPerUnit * 0.3);
      const sy = -d.dy / (CARD_H * pxPerUnit * 0.2);
      if (sy > sx && sy > 0) this.edge('changes', sy);
      else this.edge(d.dx > 0 ? 'merge' : 'close', sx, blocked);
    });
    const end = (e: PointerEvent) => {
      const d = this.drag;
      if (!d || e.pointerId !== d.id) return;
      this.drag = null;
      if (d.kind === 'pack') {
        const pack = this.packs.get(this.project)!;
        to(pack, { press: 0 }, 0.2);
        if (!d.moved) return void this.openPack();          // a tap tears it for him
        if (pack.tear > 0.5 || (Math.abs(d.vx) > 0.7 && pack.tear > 0.15)) return void this.openPack(pack.tear);
        to(pack, { tear: 0, glow: 0 }, 0.25);
        return;
      }
      const c = this.cur;
      if (this.cardState === 'facedown') return void this.reveal();
      if (this.cardState !== 'ready' || !c.pr) return;
      const { pxPerUnit } = this.stage;
      const sx = Math.abs(d.dx) / (CARD_W * pxPerUnit * 0.3);
      const sy = -d.dy / (CARD_H * pxPerUnit * 0.2);
      const flickX = Math.abs(d.vx) > 0.65 && Math.abs(d.dx) > 36;
      const flickY = d.vy < -0.65 && d.dy < -36;
      this.edge(null);
      const settle = () => to(c.p, { x: 0, y: 0, rz: 0, z: 0 }, this.reduced ? 0 : 0.32, { ease: ease.back });
      if (!d.moved) return;
      if ((sy > sx && sy >= 1) || (flickY && Math.abs(d.dy) > Math.abs(d.dx))) {
        // sending back needs his words, so the card waits, lifted
        to(c.p, { x: 0, y: 0.1, rz: 0, z: 0.1 }, 0.25, { ease: ease.out });
        this.hud.openChanges(c.pr);
        return;
      }
      if (sx >= 1 || flickX) {
        const action: Action = d.dx > 0 ? 'merge' : 'close';
        if (action === 'merge' && !this.store.canMerge(c.pr)) return this.refuse();
        return this.decide(action);
      }
      settle();
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('pointerleave', () => (this.hover.on = false));

    addEventListener('deviceorientation', (e) => {
      if (e.gamma == null || e.beta == null) return;
      this.gyro = { x: THREE.MathUtils.clamp(e.gamma / 30, -1, 1), y: THREE.MathUtils.clamp((e.beta - 45) / 30, -1, 1), on: true };
    });

    addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (this.hud.sheetOpen) {
          this.hud.closeSheet();
          if (this.cardState === 'ready') to(this.cur.p, { x: 0, y: 0, rz: 0, z: 0 }, 0.25);
        }
        return;
      }
      const t = e.target as HTMLElement;
      if (t.matches?.('textarea,input') || e.metaKey || e.ctrlKey || e.altKey || this.hud.sheetOpen) return;
      const go = e.key === 'Enter' || e.key === ' ';
      if (go && t.closest?.('button,a')) return;
      this.sfx.unlock();
      if (go) {
        e.preventDefault();
        if (this.phase === 'sealed') void this.openPack();
        else if (this.cardState === 'facedown') void this.reveal();
        return;
      }
      const action = ({ ArrowRight: 'merge', ArrowLeft: 'close', ArrowUp: 'changes', s: 'changes', S: 'changes' } as Record<string, Action>)[e.key];
      if (action) {
        e.preventDefault();
        this.hud.lit(action);
        window.setTimeout(() => this.hud.lit(null), 160);
        return this.act(action);
      }
      if (e.key.toLowerCase() === 'z') return this.undo();
      const n = Number(e.key);
      const p = this.store.deck.projects[n - 1];
      if (n && p) this.setProject(p.id);
    });

    // closing the send-back sheet without sending puts the card back down
    new MutationObserver(() => {
      if (!this.hud.sheetOpen && this.cardState === 'ready' && !this.drag && Math.abs(this.cur.p.y - 0.1) < 0.02) to(this.cur.p, { x: 0, y: 0, rz: 0, z: 0 }, 0.25);
    }).observe(document.querySelector('.sheet')!, { attributes: true, attributeFilter: ['class'] });
  }

  /** For tests and screenshots. */
  debug() {
    return { phase: this.phase, cardState: this.cardState, card: this.cur.pr?.key ?? null, project: this.project };
  }
}

const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
