import { loadSource, Saver } from './live';
import { decisionsPayload, decisionsText, Store, type Storage } from './store';
import type { Deck } from './types';

// Everything between the UI and the outside world. The UI reads `store`,
// calls store.see / decide / reopen / undo as he plays, and calls send()
// once. Nothing else in the page talks to the database or to Claude.

interface Room {
  canSendToClaudeSession?: () => Promise<string>;
  sendToClaudeSession: (data: unknown, opts?: unknown) => Promise<unknown>;
}

export type Mode =
  /** sample cards: nothing is saved anywhere but this browser, and nothing is ever sent */
  | 'sample'
  /** real cards from the artifact database: every decision is saved there as he makes it */
  | 'live';

export interface Session {
  readonly deck: Deck;
  readonly store: Store;
  readonly mode: Mode;
  /** the store could not confirm its copy in time: some cards may be missing until the next visit */
  readonly stale: boolean;
  /**
   * Marks every pending decision as sent, in the database, where Claude
   * picks them up and applies them on GitHub. Resolves with how many were
   * sent; rejects, changing nothing locally, if they could not be stored.
   * Call it straight from a click: when the page runs inside a Claude chat,
   * it also hands the decisions to that chat, which needs the click.
   */
  send(): Promise<number>;
  /** The pending decisions as plain text, for pasting into a chat with Claude. */
  text(): string;
  /** Called when a decision could not be saved. The UI shows it; the decision stays local. */
  onSaveError: (message: string) => void;
}

const claudeUse = () => (window as unknown as { claude?: { use?: (n: string) => Promise<unknown> } }).claude?.use;

export async function openSession(storage?: Storage, restored?: unknown): Promise<Session> {
  const { deck, db, saved, stale } = await loadSource();
  const store = new Store(deck, storage);
  if (restored && typeof restored === 'object') store.restore(restored as never);
  // what the database holds wins over what this browser remembers
  store.restore({ decisions: saved, opened: Object.keys(saved).map((k) => store.byKey(k)?.project ?? '') });
  const mode: Mode = db && !deck.sample ? 'live' : 'sample';
  const saver = mode === 'live' ? new Saver(db!, deck) : null;

  let room: Room | null = null;
  let roomReady = false;
  const use = claudeUse();
  if (use) {
    void use('room').then(async (r) => {
      const candidate = r as Room | null;
      if (!candidate?.sendToClaudeSession) return;
      room = candidate;
      roomReady = (await candidate.canSendToClaudeSession?.().catch(() => 'off')) === 'available';
    }, () => {});
  }

  const session: Session = {
    deck,
    store,
    mode,
    stale,
    onSaveError: () => {},
    text: () => decisionsText(deck, store.pending()),
    send() {
      const pending = store.pending();
      if (!pending.length) return Promise.resolve(0);
      if (mode === 'sample') {
        store.markSent();
        return Promise.resolve(pending.length);
      }
      // synchronous, inside his click: the chat he opened the page from gets them at once
      if (room && roomReady) void room.sendToClaudeSession(decisionsPayload(deck, pending), { deliver: 'send' }).catch(() => {});
      return Promise.all(pending.map(({ pr, decision }) => saver!.save(pr, { ...decision, sent: true }))).then(() => {
        store.markSent();
        return pending.length;
      });
    },
  };
  if (saver) {
    store.onDecision = (pr, d) => {
      saver.save(pr, d).catch((e: { code?: string }) =>
        session.onSaveError(e?.code === 'quota_exceeded' ? 'The DeckOwl database is full, so that decision was not saved.' : 'That decision was not saved. Try it again.'),
      );
    };
  }
  return session;
}
