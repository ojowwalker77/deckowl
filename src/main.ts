import './styles.css';
import { Sfx } from './audio/sfx';
import { loadSource, saveDecision } from './data/live';
import { Game, type Sender } from './game';
import { Stage } from './gl/stage';
import { Store } from './state/store';
import { FONT } from './theme';

interface Hot {
  snapshot?: (fn: () => unknown) => void;
  ready?: (start: (data: unknown) => void) => void;
  data?: unknown;
}

async function boot(hotData: unknown) {
  const q = new URLSearchParams(location.search);
  const canvas = document.getElementById('gl') as HTMLCanvasElement;
  const root = document.getElementById('app')!;
  // the card faces are painted with these fonts, so they must be in before the first card
  const fonts = [`700 40px ${FONT.display}`, `500 40px ${FONT.display}`, `600 40px ${FONT.title}`, `italic 400 40px ${FONT.title}`, `500 40px ${FONT.body}`, `700 40px ${FONT.body}`];
  const [source] = await Promise.all([loadSource(), ...fonts.map((f) => document.fonts.load(f).catch(() => []))]);
  document.querySelector('.boot')?.remove();

  let stage: Stage;
  try {
    stage = new Stage(canvas);
  } catch {
    root.innerHTML = '<p style="margin:auto;padding:24px;max-width:32ch;text-align:center">This page needs WebGL to draw the cards, and this browser would not start it. Try another browser or turn hardware acceleration on.</p>';
    return;
  }
  if (q.get('dpr')) stage.lockDpr(Number(q.get('dpr')));

  let storage: Storage | undefined;
  try {
    storage = window.localStorage;
  } catch {
    storage = undefined;
  }
  const { deck, db, saved } = source;
  const store = new Store(deck, storage);
  if (hotData && typeof hotData === 'object') store.restore(hotData as never);
  // what is in the database wins over what this browser remembers
  store.restore({ decisions: saved, opened: Object.keys(saved).map((k) => store.byKey(k)?.project ?? '') });

  const sfx = new Sfx();
  try {
    sfx.muted = !!storage?.getItem('deckowl-muted');
  } catch { /* default: sound on */ }

  let sender: Sender | null = null;
  const live = !!db && !deck.sample;
  if (live) {
    // every decision is saved as he makes it, unsent; sending marks them sent for Claude to apply
    store.onDecision = (pr, d) => {
      saveDecision(db!, deck, pr, d).catch(() => game.hud.toast('That decision was not saved. Try it again.'));
    };
    sender = (pending) => Promise.all(pending.map(({ pr, decision }) => saveDecision(db!, deck, pr, { ...decision, sent: true }))).then(() => {});
  }
  const game = new Game(stage, store, sfx, root, sender);
  game.hud.live = live;
  root.querySelector('[data-el=snd]')?.setAttribute('aria-pressed', String(!sfx.muted));
  (window as unknown as { claude?: { hot?: Hot } }).claude?.hot?.snapshot?.(() => store.snapshot());
  Object.assign(window, { __deckowl: { stage, store, game } });
  stage.start();
}

const hot = (window as unknown as { claude?: { hot?: Hot } }).claude?.hot;
if (hot?.ready) hot.ready((data) => void boot(data));
else void boot(hot?.data);
