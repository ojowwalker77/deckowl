import { checksLabel, flagFor, plural } from '../core/flags';
import { prUrl } from '../core/deck';
import type { Store } from '../core/store';
import { TIER } from '../theme';
import type { Action, PR } from '../core/types';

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
const PAST: Record<Action, string> = { merge: 'Merge', close: 'Close', changes: 'Sent back' };
const SUGGESTIONS = ['Make it smaller', 'Add a test', 'Keep the old way behind a switch', 'Split it in two'];

/** Everything that is HTML: the bars, the sheets, the summary. The cards themselves are on the canvas. */
export class Hud {
  private el: Record<string, HTMLElement> = {};
  private state: HudState = { phase: 'sealed', card: null, ready: false, waiting: false };
  private toastTimer = 0;
  private sheetKind: '' | 'changes' | 'review' = '';
  /** decisions go to the artifact's database */
  live = false;

  constructor(root: HTMLElement, private store: Store, private on: HudHandlers) {
    root.innerHTML = `
<header class="top">
  <span class="mark"><svg aria-hidden="true" viewBox="0 0 36 38" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round">
    <path d="M7 32 1 7 21 2l1 4M10 34 7 7l21-2v3"/>
    <rect x="12" y="10" width="21" height="26" rx="2" transform="rotate(5 22 23)" fill="currentColor"/>
    <path d="M15 17l8 3 7-2-2 8-6 5-5-6z" fill="#142319" stroke="none"/>
    <path d="M20 23h.1m5 .45h.1" stroke-width="2.8" stroke-linecap="round"/>
  </svg>DeckOwl</span>
  <nav class="tabs" role="tablist" aria-label="Projects" data-el="tabs"></nav>
  <button class="snd" data-el="snd" aria-label="Sound" aria-pressed="true">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path class="wave" d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/><path class="cross" d="M17 9.5l5 5M22 9.5l-5 5"/></svg>
  </button>
</header>
<main class="mid" data-el="mid">
  <div class="banner" data-el="banner" aria-hidden="true"></div>
  <section class="summary" data-el="summary" hidden></section>
  <section class="dawn" data-el="dawn" hidden></section>
</main>
<footer class="bottom">
  <p class="hint" data-el="hint"></p>
  <div class="acts" data-el="acts" hidden>
    <button class="act close" data-act="close" aria-keyshortcuts="ArrowLeft"><span class="stamp"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg></span>Close<kbd aria-hidden="true">←</kbd></button>
    <button class="act changes" data-act="changes" aria-keyshortcuts="ArrowUp"><span class="stamp"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 7L4.5 11.5 9 16"/><path d="M5 11.5h9.5a5 5 0 0 1 0 10H12"/></svg></span>Send back<kbd aria-hidden="true">↑</kbd></button>
    <button class="act merge" data-act="merge" aria-keyshortcuts="ArrowRight"><span class="stamp"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>Merge<kbd aria-hidden="true">→</kbd></button>
  </div>
  <div class="tray">
    <button class="undo" data-el="undo" hidden><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M8 4 3 9l5 5M4 9h10a6 6 0 0 1 0 12h-3"/></svg>Undo</button>
    <a class="gh" data-el="gh" target="_blank" rel="noopener" hidden>View on GitHub<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 19 19 5M6 5h13v13"/></svg></a>
    <button class="send" data-el="send" hidden></button>
  </div>
</footer>
<div class="scrim" data-el="scrim"></div>
<section class="sheet" data-el="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title"></section>
<div class="toast" data-el="toast" aria-hidden="true"></div>
<div class="sr" data-el="live" aria-live="polite"></div>
<article class="sr" data-el="reader" aria-label="Card in hand"></article>`;
    root.querySelectorAll<HTMLElement>('[data-el]').forEach((e) => (this.el[e.dataset.el!] = e));
    root.addEventListener('click', (e) => this.click(e));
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

  private click(e: Event) {
    const t = e.target as HTMLElement;
    const hit = (sel: string) => t.closest<HTMLElement>(sel);
    let b: HTMLElement | null;
    if ((b = hit('[data-tab]'))) return this.on.tab(b.dataset.tab!);
    if ((b = hit('[data-act]'))) return this.on.act(b.dataset.act as Action);
    if (hit('[data-el=undo]')) return this.on.undo();
    if (hit('[data-open]')) return this.on.openPack();
    if (hit('[data-reveal]')) return this.on.reveal();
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

  /** Redraw the bars from the store and the given state. Cheap; call after anything changes. */
  update(state: HudState = this.state) {
    this.state = state;
    const { store, el } = this;
    const { deck } = store;
    const cur = store.project;

    el.tabs.innerHTML = deck.projects
      .map((p) => {
        const left = store.remaining(p.id);
        const total = store.all(p.id).length;
        return `<button class="tab" role="tab" data-tab="${esc(p.id)}" aria-selected="${p.id === cur}" aria-label="${esc(p.name)}, ${left ? plural(left, 'card') + ' left' : 'all decided'}">${esc(p.name)}<span class="tc${left ? '' : ' done'}">${left ? left : total ? '✓' : '0'}</span></button>`;
      })
      .join('');

    const inCards = state.phase === 'cards';
    const gh = el.gh as HTMLAnchorElement;
    const url = state.card && state.ready ? prUrl(deck, state.card) : '';
    gh.hidden = !url;
    if (url) {
      gh.href = url;
      gh.setAttribute('aria-label', `Open #${state.card!.number} on GitHub`);
    }

    // the one thing to do next
    const showActs = inCards && !!state.card && state.ready;
    el.acts.hidden = !showActs;
    el.hint.hidden = showActs;
    if (showActs) {
      const merge = el.acts.querySelector<HTMLButtonElement>('[data-act=merge]')!;
      const can = store.canMerge(state.card!);
      merge.disabled = !can;
      merge.title = can ? '' : flagFor(state.card!)?.text ?? '';
    } else if (state.phase === 'sealed') {
      el.hint.innerHTML = '<span>Swipe across the top to open</span><kbd>or press Enter</kbd>';
    } else if (inCards && state.waiting) {
      el.hint.textContent = 'This one glows. Tap to turn it over.';
    } else el.hint.textContent = '';
    if (state.phase === 'done' || state.phase === 'dawn') el.hint.hidden = true;

    el.undo.hidden = !store.canUndo || state.phase === 'opening' || state.phase === 'dawn';
    const pending = store.pending().length;
    el.send.hidden = !pending || state.phase === 'dawn';
    el.send.textContent = store.allDecided() ? `Send ${plural(pending, 'decision')}` : `Review ${pending}`;
    el.send.classList.toggle('wait', !store.allDecided());

    // what a screen reader gets instead of the picture
    const c = state.card;
    el.reader.textContent = c && state.ready
      ? `${TIER[c.rank].label}. Number ${c.number}: ${c.title}. ${c.what} ${flagFor(c)?.text ?? ''} ${c.why} Plus ${c.additions}, minus ${c.deletions}, ${plural(c.files, 'file')}, ${checksLabel(c)}.`
      : '';
  }

  // ---- the summary once a pack is decided ----
  showSummary(project: string) {
    const { store } = this;
    const p = store.deck.projects.find((x) => x.id === project);
    if (!p) {
      // no open PRs in his name at all
      this.el.summary.innerHTML = `<h2>Nothing to decide</h2><p class="sum">You have no open pull requests. New ones show up here as Claude opens them.</p>`;
      this.el.summary.hidden = false;
      return;
    }
    const all = [...store.all(project)].sort((a, b) => b.rank - a.rank || a.number - b.number);
    const next = store.deck.projects.find((x) => x.id !== project && store.remaining(x.id) > 0);
    const pending = store.pending().length;
    const counts = (['merge', 'changes', 'close'] as Action[])
      .map((a) => [a, store.count(project, a)] as const)
      .filter(([, n]) => n)
      .map(([a, n]) => `<span class="${a}"><b>${n}</b>${a === 'merge' ? 'to merge' : a === 'changes' ? 'sent back' : 'to close'}</span>`)
      .join('');
    this.el.summary.innerHTML = all.length
      ? `<h2>${esc(p.name)}, decided</h2>
<p class="sum">${counts}</p>
<div class="grid">${all
          .map((pr) => {
            const d = store.decisions.get(pr.key)!;
            return `<button class="mini ${d.action}${d.sent ? ' sent' : ''}" style="--c:${TIER[pr.rank].accent}" data-reopen="${esc(pr.key)}" aria-label="#${pr.number}, ${TIER[pr.rank].label}, ${PAST[d.action]}: ${esc(pr.title)}. Decide again"${d.sent ? ' disabled' : ''}><img alt="" src="${this.on.thumb(pr)}"><span class="num">#${pr.number}</span><span class="st">${PAST[d.action]}</span></button>`;
          })
          .join('')}</div>
<p class="note">${pending ? 'Tap a card to decide on it again. Nothing has reached GitHub yet.' : 'These are sent.'}</p>
<div class="cta">${next ? `<button class="big" data-next="${esc(next.id)}">Open the ${esc(next.name)} pack</button>` : ''}${pending ? `<button class="big${next ? ' quiet' : ''}" data-review>${next ? 'Review' : `Send ${plural(pending, 'decision')}`}</button>` : ''}</div>`
      : `<h2>${esc(p.name)}</h2><p class="sum">This pack is empty.</p><div class="cta">${next ? `<button class="big" data-next="${esc(next.id)}">Open the ${esc(next.name)} pack</button>` : ''}</div>`;
    this.el.summary.hidden = false;
    this.el.summary.scrollTop = 0;
  }
  hideSummary() {
    this.el.summary.hidden = true;
  }

  showDawn(sent: number) {
    const sample = this.store.deck.sample;
    this.el.dawn.innerHTML = `<h2>All sent</h2><p>${sample ? `These were sample cards, so nothing went anywhere.` : `${plural(sent, 'decision')} sent. Claude takes it from here on GitHub.`}</p>${sample ? '<button class="big" data-again>Play the sample again</button>' : ''}`;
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
  lit(action: Action | null) {
    this.el.acts.querySelectorAll<HTMLElement>('.act').forEach((b) => b.classList.toggle('lit', b.dataset.act === action));
  }
  toast(msg: string) {
    const t = this.el.toast;
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => t.classList.remove('on'), 2600);
    this.say(msg);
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
<p class="sub">Claude reworks it with your note and it comes back as a new card.</p>
<label class="sr" for="note">What should change</label>
<textarea id="note" placeholder="What should change?">${esc(pre)}</textarea>
<div class="sugs">${SUGGESTIONS.map((s) => `<button data-sug="${esc(s)}">${esc(s)}</button>`).join('')}</div>
<div class="row"><button class="big quiet" data-shut>Keep it in hand</button><button class="big go" data-sendback="${esc(pr.key)}">Send back<kbd aria-hidden="true">↑</kbd></button></div>`);
  }
  openReview() {
    const { store } = this;
    const pending = store.pending();
    const sample = store.deck.sample;
    const left = store.deck.prs.length - store.decisions.size;
    const order: Action[] = ['merge', 'changes', 'close'];
    const rows = [...pending]
      .sort((a, b) => order.indexOf(a.decision.action) - order.indexOf(b.decision.action) || b.pr.rank - a.pr.rank)
      .map(({ pr, decision }) => `<li><span class="v ${decision.action}">${PAST[decision.action]}</span><span class="t"><b>#${pr.number}</b>${esc(pr.title)}</span>${decision.note ? `<span class="n">${esc(decision.note)}</span>` : ''}</li>`)
      .join('');
    this.openSheet('review', `<h2 id="sheet-title">${plural(pending.length, 'decision')}</h2>
<p class="sub">${left ? `${plural(left, 'card')} still undecided. ` : ''}Nothing changes on GitHub until you send these.</p>
<ul class="list">${rows}</ul>
<p class="status" role="status">${sample ? 'These are sample cards: sending only plays the ending.' : 'Claude applies them on GitHub once they are sent.'}</p>
<div class="row"><button class="big quiet" data-copy>Copy</button>${sample ? '<button class="big" data-go>Finish the sample</button>' : `<button class="big" data-go>Send ${plural(pending.length, 'decision')}</button>`}</div>`);
  }
  sendFailed() {
    this.status('These were not saved. Check your connection and send again, or copy them into your chat with Claude.');
  }
}
