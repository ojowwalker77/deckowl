import { checksLabel, flagFor, plural } from '../core/flags';
import { prUrl } from '../core/deck';
import type { Store } from '../core/store';
import { TIER } from '../theme';
import type { Action, PR } from '../core/types';
import felt from '../gl/table.webp';

export type Phase = 'sealed' | 'opening' | 'cards' | 'done' | 'dawn';

export interface HudState {
  phase: Phase;
  /** the card in his hand, if any */
  card: PR | null;
  /** face up and ready for a decision */
  ready: boolean;
  /** face down, waiting for his tap */
  waiting: boolean;
}

export interface HudHandlers {
  tab(project: string): void;
  act(action: Action): void;
  undo(): void;
  openPack(): void;
  reveal(): void;
  sendBack(key: string, note: string): void;
  reopen(key: string): void;
  review(): void;
  send(): void;
  copy(): Promise<boolean>;
  mute(): boolean;
  playAgain(): void;
  thumb(pr: PR): string;
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const NAME: Record<Action, string> = { close: 'Close', changes: 'Send back', merge: 'Merge' };
const PILE: Record<Action, string> = { merge: 'Merge', changes: 'Sent back', close: 'Close' };
const ORDER: Action[] = ['close', 'changes', 'merge'];
const SUGGESTIONS = ['Make it smaller', 'Add a test', 'Keep the old way behind a switch', 'Split it in two'];

// ---------------------------------------------------------------- the felt layout
// One band printed on the felt, like the arc on a card table, split into
// three fields. Each field is a place the card can go and the pile it lands
// on. The geometry is a ring segment around a centre far above the screen.
const W = 400;
const H = 134;
const CX = W / 2;
const CY = -430;
const R_IN = 470; // top edge of the band
const R_OUT = 556; // bottom edge
const SPAN = Math.asin((W / 2 - 8) / R_OUT); // half the band's angle
// positive angles lie left of centre, so fields read left to right as the angle falls
const pt = (r: number, a: number) => [CX - r * Math.sin(a), CY + r * Math.cos(a)].map((v) => v.toFixed(1)).join(' ');
const ringPath = (a0: number, a1: number, r0: number, r1: number) =>
  `M${pt(r0, a0)} A${r0} ${r0} 0 0 0 ${pt(r0, a1)} L${pt(r1, a1)} A${r1} ${r1} 0 0 1 ${pt(r1, a0)} Z`;
const arcPath = (a0: number, a1: number, r: number) => `M${pt(r, a0)} A${r} ${r} 0 0 0 ${pt(r, a1)}`;

function layoutSvg(): string {
  // fields run left to right: Close, Send back, Merge, inside one printed band
  const edges = [SPAN, SPAN / 3, -SPAN / 3, -SPAN];
  const fields = ORDER.map((a, i) => {
    const [a0, a1] = [edges[i], edges[i + 1]];
    return `<g class="field ${a}" data-field="${a}">
      <path class="fill" d="${ringPath(a0, a1, R_IN, R_OUT)}"/>
      <path id="lbl-${a}" class="guide" d="${arcPath(a0, a1, R_IN + 38)}"/>
      <path id="cnt-${a}" class="guide" d="${arcPath(a0, a1, R_IN + 66)}"/>
      <text class="name"><textPath href="#lbl-${a}" startOffset="50%">${NAME[a]}</textPath></text>
      <text class="count"><textPath href="#cnt-${a}" startOffset="50%" data-count="${a}"></textPath></text>
    </g>`;
  }).join('');
  const divider = (a: number) => `<path class="divider" d="M${pt(R_IN, a)} L${pt(R_OUT, a)}"/>`;
  return `<svg class="felt" viewBox="0 0 ${W} ${H}" aria-hidden="true">
    ${fields}
    <path class="band" d="${ringPath(SPAN, -SPAN, R_IN, R_OUT)}"/>
    <path class="inner" d="${arcPath(SPAN - 0.012, -SPAN + 0.012, R_IN + 6)}"/>
    ${divider(SPAN / 3)}${divider(-SPAN / 3)}
  </svg>`;
}

/** Everything that is HTML: the printed layout, the sheets, the piles. The cards themselves are on the canvas. */
export class Hud {
  private el: Record<string, HTMLElement> = {};
  private state: HudState = { phase: 'sealed', card: null, ready: false, waiting: false };
  private toastTimer = 0;
  private sheetKind: '' | 'changes' | 'review' = '';
  /** decisions go to the worker */
  live = false;

  constructor(root: HTMLElement, private store: Store, private on: HudHandlers) {
    document.documentElement.style.setProperty('--felt-img', `url("${felt}")`);
    root.innerHTML = `
<header class="top">
  <nav class="rail" role="tablist" aria-label="Repositories" data-el="tabs"></nav>
  <button class="snd" data-el="snd" aria-label="Sound" aria-pressed="true">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18V6L7.5 9.5H4z"/><path class="wave" d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/><path class="cross" d="M16 10l4 4M20 10l-4 4"/></svg>
  </button>
</header>
<p class="toast" data-el="toast" role="status"></p>
<main class="mid" data-el="mid">
  <div class="banner" data-el="banner" aria-hidden="true"></div>
  <section class="piles" data-el="summary" hidden></section>
  <section class="dawn" data-el="dawn" hidden></section>
</main>
<footer class="bottom" data-el="bottom">
  <p class="hint" data-el="hint"></p>
  <div class="layout" data-el="acts">
    ${layoutSvg()}
    <div class="hits">
      ${ORDER.map((a) => `<button class="hit" data-act="${a}" aria-keyshortcuts="${a === 'close' ? 'ArrowLeft' : a === 'merge' ? 'ArrowRight' : 'ArrowUp'}">${NAME[a]}</button>`).join('')}
    </div>
  </div>
  <div class="tray">
    <button class="undo" data-el="undo" hidden>Undo</button>
    <a class="gh" data-el="gh" target="_blank" rel="noopener" hidden>Open on GitHub</a>
    <button class="send" data-el="send" hidden></button>
  </div>
</footer>
<div class="scrim" data-el="scrim"></div>
<section class="sheet" data-el="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title"></section>
<div class="sr" data-el="live" aria-live="polite"></div>
<article class="sr" data-el="reader" aria-label="Card in hand"></article>`;
    root.querySelectorAll<HTMLElement>('[data-el]').forEach((e) => (this.el[e.dataset.el!] = e));
    root.addEventListener('click', (e) => this.click(e));
    // keyboard focus on a hit area lights its printed field
    root.addEventListener('focusin', (e) => this.focusField((e.target as HTMLElement).closest<HTMLElement>('.hit')?.dataset.act ?? null));
    root.addEventListener('focusout', () => this.focusField(null));
    this.el.sheet.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter' && ((e as KeyboardEvent).metaKey || (e as KeyboardEvent).ctrlKey)) this.el.sheet.querySelector<HTMLElement>('[data-sendback]')?.click();
    });
    this.update(this.state);
  }

  get sheetOpen() {
    return this.sheetKind !== '';
  }
  /** where the canvas may put the card, in CSS px */
  midRect(): DOMRect {
    return this.el.mid.getBoundingClientRect();
  }

  private field(a: string) {
    return this.el.acts.querySelector<SVGGElement>(`.field.${a}`)!;
  }
  private focusField(a: string | null) {
    for (const f of ORDER) this.field(f).classList.toggle('focus', f === a);
  }

  private click(e: Event) {
    const t = e.target as HTMLElement;
    const hit = (sel: string) => t.closest<HTMLElement>(sel);
    let b: HTMLElement | null;
    if ((b = hit('[data-tab]'))) return this.on.tab(b.dataset.tab!);
    if ((b = hit('[data-act]'))) return this.on.act(b.dataset.act as Action);
    if (hit('[data-el=undo]')) return this.on.undo();
    if (hit('[data-el=snd]')) {
      const muted = this.on.mute();
      this.el.snd.setAttribute('aria-pressed', String(!muted));
      return;
    }
    if (hit('[data-el=send]') || hit('[data-review]')) return this.on.review();
    if (hit('[data-el=scrim]') || hit('[data-shut]')) return this.closeSheet();
    if ((b = hit('[data-sug]'))) {
      const n = this.el.sheet.querySelector('textarea')!;
      n.value = (n.value.trim() ? n.value.trim() + ' ' : '') + b.dataset.sug + '.';
      n.focus();
      return;
    }
    if ((b = hit('[data-sendback]'))) {
      const note = this.el.sheet.querySelector('textarea')!.value;
      this.closeSheet();
      return this.on.sendBack(b.dataset.sendback!, note);
    }
    if ((b = hit('[data-reopen]'))) return this.on.reopen(b.dataset.reopen!);
    if ((b = hit('[data-next]'))) return this.on.tab(b.dataset.next!);
    if (hit('[data-go]')) return this.on.send();
    if (hit('[data-again]')) return this.on.playAgain();
    if (hit('[data-copy]')) {
      void this.on.copy().then((ok) => this.status(ok ? 'Copied. Paste it into your chat with Claude.' : 'Copying was blocked here. Select the text above instead.'));
      return;
    }
  }

  /** Redraw from the store and the given state. Cheap; call after anything changes. */
  update(state: HudState = this.state) {
    this.state = state;
    const { store, el } = this;
    const { deck } = store;
    const cur = store.project;

    el.tabs.innerHTML = deck.projects
      .map((p) => {
        const left = store.remaining(p.id);
        return `<button class="pack${left ? '' : ' done'}" role="tab" data-tab="${esc(p.id)}" aria-selected="${p.id === cur}" aria-label="${esc(p.name)}, ${left ? plural(left, 'card') + ' left' : 'all decided'}">${esc(p.name)}<span class="left">${left || '✓'}</span></button>`;
      })
      .join('');
    el.tabs.querySelector<HTMLElement>('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });

    const inCards = state.phase === 'cards';
    const ready = inCards && !!state.card && state.ready;
    const gh = el.gh as HTMLAnchorElement;
    const url = ready ? prUrl(deck, state.card!) : '';
    gh.hidden = !url;
    if (url) {
      gh.href = url;
      gh.setAttribute('aria-label', `Open #${state.card!.number} on GitHub`);
    }

    // the printed layout: every field shows its pile; it only takes a card when one is face up
    const showLayout = state.phase === 'sealed' || state.phase === 'opening' || inCards;
    el.acts.hidden = !showLayout;
    el.acts.classList.toggle('asleep', !ready);
    for (const a of ORDER) {
      const btn = el.acts.querySelector<HTMLButtonElement>(`.hit[data-act=${a}]`)!;
      const n = store.count(cur, a);
      let blockedBy = '';
      if (ready && a === 'merge' && !store.canMerge(state.card!)) {
        const c = state.card!;
        blockedBy = c.checks === 'fail' ? 'Checks failed' : c.checks === 'running' ? 'Checks running' : 'Needs a rebase';
      }
      btn.disabled = !ready || !!blockedBy;
      btn.title = blockedBy ? flagFor(state.card!)?.text ?? '' : '';
      btn.setAttribute('aria-label', `${NAME[a]}${blockedBy ? `, unavailable: ${blockedBy}` : ''}. ${plural(n, 'card')} here so far.`);
      this.field(a).classList.toggle('blocked', !!blockedBy);
      const count = el.acts.querySelector(`[data-count=${a}]`)!;
      count.textContent = blockedBy || (n ? String(n) : '');
    }

    el.hint.textContent =
      state.phase === 'sealed' ? 'Swipe across the top of the pack to tear it open'
      : inCards && state.waiting ? 'This one glows. Tap it to turn it over.'
      : '';
    el.hint.hidden = !el.hint.textContent;

    el.undo.hidden = !store.canUndo || state.phase === 'opening' || state.phase === 'dawn';
    const pending = store.pending().length;
    el.send.hidden = !pending || state.phase === 'dawn' || state.phase === 'done';
    el.send.textContent = store.allDecided() ? `Send ${pending}` : `Review ${pending}`;
    el.bottom.classList.toggle('away', state.phase === 'done' || state.phase === 'dawn');

    // what a screen reader gets instead of the picture
    const c = state.card;
    el.reader.textContent = c && state.ready
      ? `${TIER[c.rank].label}. Number ${c.number}: ${c.title}. ${c.what} ${flagFor(c)?.text ?? ''} ${c.why} Plus ${c.additions}, minus ${c.deletions}, ${plural(c.files, 'file')}, ${checksLabel(c)}.`
      : '';
  }

  /** While he drags a card: how far it leans toward a field, 0..1. */
  lean(action: Action | null, strength: number, blocked = false) {
    for (const a of ORDER) {
      const g = this.field(a);
      g.style.setProperty('--lean', a === action ? String(Math.min(1, Math.max(0, strength)) * (blocked ? 0.25 : 1)) : '0');
    }
  }
  lit(action: Action | null) {
    for (const a of ORDER) this.field(a).classList.toggle('lit', a === action);
  }

  // ---- the piles, once a pack is decided ----
  showSummary(project: string) {
    const { store } = this;
    const p = store.deck.projects.find((x) => x.id === project);
    const box = this.el.summary;
    if (!p) {
      box.innerHTML = `<h2>Nothing to decide</h2><p class="said">You have no open pull requests. New ones appear here as Claude opens them.</p>`;
      box.hidden = false;
      return;
    }
    const next = store.deck.projects.find((x) => x.id !== project && store.remaining(x.id) > 0);
    const pending = store.pending().length;
    const all = store.all(project);
    const piles = (['merge', 'changes', 'close'] as Action[])
      .map((a) => [a, all.filter((pr) => store.decisions.get(pr.key)?.action === a).sort((x, y) => y.rank - x.rank || x.number - y.number)] as const)
      .filter(([, prs]) => prs.length);
    const said = piles.map(([a, prs]) => `${prs.length} ${a === 'merge' ? 'to merge' : a === 'changes' ? 'sent back' : 'to close'}`).join(', ');
    box.innerHTML = `<h2>${esc(p.name)}</h2>
<p class="said">${said}. ${pending ? 'Tap a card to decide again. Nothing has reached GitHub yet.' : 'All sent.'}</p>
${piles
  .map(
    ([a, prs]) => `<div class="pile ${a}"><h3>${PILE[a]}<span>${prs.length}</span></h3><div class="fan">${prs
      .map((pr, i) => {
        const d = store.decisions.get(pr.key)!;
        return `<button class="mini" style="--i:${i};--y:${(i % 2) * 3}px" data-reopen="${esc(pr.key)}" aria-label="#${pr.number}, ${TIER[pr.rank].label}: ${esc(pr.title)}. ${d.sent ? 'Sent' : 'Decide again'}"${d.sent ? ' disabled' : ''}><img alt="" src="${this.on.thumb(pr)}"></button>`;
      })
      .join('')}</div></div>`,
  )
  .join('')}
<div class="next">${next ? `<button class="field-btn primary" data-next="${esc(next.id)}">Open ${esc(next.name)}</button>` : ''}${pending ? `<button class="field-btn${next ? '' : ' primary'}" data-review>${next ? `Review ${pending}` : `Send ${pending}`}</button>` : ''}</div>`;
    box.hidden = false;
    box.scrollTop = 0;
  }
  hideSummary() {
    this.el.summary.hidden = true;
  }

  showDawn(sent: number) {
    const sample = this.store.deck.sample;
    this.el.dawn.innerHTML = `<h2>All sent</h2><p>${sample ? 'These were sample cards, so nothing went anywhere.' : `${plural(sent, 'decision')} made on GitHub.`}</p>${sample ? '<button class="field-btn primary" data-again>Play the sample again</button>' : ''}`;
    this.el.dawn.hidden = false;
    this.el.summary.hidden = true;
  }
  hideDawn() {
    this.el.dawn.hidden = true;
  }

  // ---- small feedback ----
  banner(text: string, color: string) {
    const b = this.el.banner;
    b.textContent = text;
    b.style.setProperty('--c', color);
    b.classList.remove('on');
    void b.offsetWidth;
    b.classList.add('on');
  }
  toast(msg: string) {
    const t = this.el.toast;
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => t.classList.remove('on'), 3200);
  }
  say(msg: string) {
    this.el.live.textContent = msg;
  }
  private status(msg: string) {
    const s = this.el.sheet.querySelector('.status');
    if (s) s.textContent = msg;
    this.say(msg);
  }

  // ---- sheets ----
  private openSheet(kind: 'changes' | 'review', html: string) {
    this.sheetKind = kind;
    this.el.sheet.innerHTML = html;
    this.el.sheet.classList.add('on');
    this.el.scrim.classList.add('on');
    window.setTimeout(() => this.el.sheet.querySelector<HTMLElement>('textarea,[data-go],[data-copy]')?.focus(), 80);
  }
  closeSheet() {
    this.sheetKind = '';
    this.el.sheet.classList.remove('on');
    this.el.scrim.classList.remove('on');
  }
  openChanges(pr: PR) {
    const pre = pr.checks === 'fail' ? `Fix the failing check: ${pr.checksNote}` : '';
    this.openSheet('changes', `<h2 id="sheet-title">Send #${pr.number} back</h2>
<p class="sub">Say what should change. Claude reworks it and it returns as a new card.</p>
<label class="sr" for="note">What should change</label>
<textarea id="note" placeholder="What should change?">${esc(pre)}</textarea>
<div class="sugs">${SUGGESTIONS.map((s) => `<button data-sug="${esc(s)}">${esc(s)}</button>`).join('')}</div>
<div class="row"><button class="field-btn" data-shut>Keep it</button><button class="field-btn primary changes" data-sendback="${esc(pr.key)}">Send back</button></div>`);
  }
  openReview() {
    const { store } = this;
    const pending = store.pending();
    const sample = store.deck.sample;
    const left = store.deck.prs.length - store.decisions.size;
    const groups = (['merge', 'changes', 'close'] as Action[])
      .map((a) => [a, pending.filter((x) => x.decision.action === a).sort((x, y) => y.pr.rank - x.pr.rank)] as const)
      .filter(([, xs]) => xs.length)
      .map(
        ([a, xs]) => `<div class="group ${a}"><h3>${PILE[a]}<span>${xs.length}</span></h3><ul>${xs
          .map(({ pr, decision }) => `<li><span class="num">#${pr.number}</span><span class="t">${esc(pr.title)}</span>${decision.note ? `<span class="n">${esc(decision.note)}</span>` : ''}</li>`)
          .join('')}</ul></div>`,
      )
      .join('');
    this.openSheet('review', `<h2 id="sheet-title">Send ${plural(pending.length, 'decision')}</h2>
<p class="sub">${left ? `${plural(left, 'card')} still undecided. ` : ''}${sample ? 'These are sample cards, so sending only plays the ending.' : 'Nothing changes on GitHub until you send.'}</p>
<div class="groups">${groups}</div>
<p class="status" role="status"></p>
<div class="row"><button class="field-btn" data-copy>Copy as text</button><button class="field-btn primary" data-go>${sample ? 'Finish the sample' : `Send ${pending.length}`}</button></div>`);
  }
  sendFailed() {
    this.status('Nothing was sent: GitHub could not be reached. Send again, or copy them into your chat with Claude.');
  }
}
