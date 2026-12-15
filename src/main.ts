import './styles.css';
import { Sfx } from './audio/sfx';
import { openSession, type Session } from './core/session';
import { Game } from './game';
import { Stage } from './gl/stage';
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
  let storage: Storage | undefined;
  try {
    storage = window.localStorage;
  } catch {
    storage = undefined;
  }
  // the card faces are painted with these fonts, so they must be in before the first card
  const fonts = [`700 40px ${FONT.display}`, `500 40px ${FONT.display}`, `600 40px ${FONT.title}`, `italic 400 40px ${FONT.title}`, `500 40px ${FONT.body}`, `700 40px ${FONT.body}`];
  let session: Session;
  try {
    [session] = await Promise.all([openSession(storage, hotData), ...fonts.map((f) => document.fonts.load(f).catch(() => []))]);
  } catch (e) {
    const p = document.querySelector('.boot') ?? root.appendChild(document.createElement('p'));
    p.className = 'boot';
    p.textContent = e instanceof Error ? e.message : 'Your pull requests could not be loaded. Reload to try again.';
    (p as HTMLElement).style.animation = 'none';
    (p as HTMLElement).style.font = '500 18px/1.4 var(--body)';
    (p as HTMLElement).style.padding = '24px';
    return;
  }
  document.querySelector('.boot')?.remove();

  let stage: Stage;
  try {
    stage = new Stage(canvas);
  } catch {
    root.innerHTML = '<p style="margin:auto;padding:24px;max-width:32ch;text-align:center">This page needs WebGL to draw the cards, and this browser would not start it. Try another browser or turn hardware acceleration on.</p>';
    return;
  }
  if (q.get('dpr')) stage.lockDpr(Number(q.get('dpr')));

  const sfx = new Sfx();
  try {
    sfx.muted = !!storage?.getItem('deckowl-muted');
  } catch { /* default: sound on */ }
  const game = new Game(stage, session, sfx, root);
  game.hud.live = session.mode === 'live';
  session.onSaveError = (m) => game.hud.toast(m);
  root.querySelector('[data-el=snd]')?.setAttribute('aria-pressed', String(!sfx.muted));
  (window as unknown as { claude?: { hot?: Hot } }).claude?.hot?.snapshot?.(() => session.store.snapshot());
  Object.assign(window, { __deckowl: { stage, store: session.store, game, session } });
  stage.start();
}

const hot = (window as unknown as { claude?: { hot?: Hot } }).claude?.hot;
if (hot?.ready) hot.ready((data) => void boot(data));
else void boot(hot?.data);
