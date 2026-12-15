import { loadSource, Saver, sendAll, type SendResult } from './live';
import { decisionsText, Store, type Storage } from './store';
import type { Deck } from './types';

// Everything between the UI and the outside world. The UI reads `store`,
// calls store.see / decide / reopen / undo as he plays, and calls send()
// when he presses Send. Nothing else in the page talks to the worker.

export type Mode =
  /** sample cards: nothing is saved anywhere but this browser, and nothing is ever sent */
  | 'sample'
  /** his real open PRs, through the DeckOwl worker: decisions are saved there as he makes them */
  | 'live';

export interface SendOutcome {
  /** decisions that happened on GitHub */
  done: number;
  /** decisions GitHub refused; their cards are back in his hand with the reason on them */
  refused: SendResult[];
}

export interface Session {
  readonly deck: Deck;
  readonly store: Store;
  readonly mode: Mode;
  /** his GitHub login in live mode, else '' */
  readonly login: string;
  /**
   * Applies every pending decision on GitHub. Refused ones come back
   * undecided, with GitHub's reason added to the card's note. Rejects,
   * changing nothing, if the worker could not be reached.
   */
  send(): Promise<SendOutcome>;
  /** The pending decisions as plain text, for a Copy button. */
  text(): string;
  /** Called when a decision could not be saved. The UI shows it; the decision stays local. */
  onSaveError: (message: string) => void;
}

export async function openSession(storage?: Storage, restored?: unknown): Promise<Session> {
  const { deck, live, login, saved } = await loadSource();
  const store = new Store(deck, storage);
  if (restored && typeof restored === 'object') store.restore(restored as never);
  if (live) {
    // the worker's copy wins over what this browser remembers
    for (const k of [...store.decisions.keys()]) if (!saved[k]) store.decisions.delete(k);
    store.restore({ decisions: saved, opened: Object.keys(saved).map((k) => store.byKey(k)?.project ?? '') });
  }
  const mode: Mode = live ? 'live' : 'sample';
  const saver = live ? new Saver(deck) : null;

  const session: Session = {
    deck,
    store,
    mode,
    login,
    onSaveError: () => {},
    text: () => decisionsText(deck, store.pending()),
    async send() {
      const pending = store.pending();
      if (!pending.length) return { done: 0, refused: [] };
      if (!saver) {
        store.markSent();
        return { done: pending.length, refused: [] };
      }
      await saver.settled(); // every decision he made is on the worker before it applies them
      const results = await sendAll();
      const refused = results.filter((r) => !r.ok);
      store.markSent();
      for (const r of refused) {
        const key = `${r.repo.toLowerCase()}#${r.number}`;
        const pr = store.byKey(key);
        if (pr) pr.note = r.message + (pr.note ? ` ${pr.note}` : '');
        store.forget(key);
      }
      return { done: results.length - refused.length, refused };
    },
  };
  if (saver) {
    store.onDecision = (pr, d) => {
      saver.save(pr, d).catch((e: Error) => session.onSaveError(e.message));
    };
  }
  return session;
}
