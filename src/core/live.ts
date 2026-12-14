import type { Decision, Deck, PR } from './types';
import { docId, normalizeDeck, sampleDeck } from './deck';

// The artifact's database is the meeting point (see docs/CONTRACT.md):
//   prs/<id>        one card per open PR, written by whichever Claude session opened it
//   decisions/<id>  what he decided; Claude applies the sent ones on GitHub

interface Meta { fromCache: boolean }
interface Snap { id: string; exists?: boolean; data(): Record<string, unknown> | undefined }
interface QuerySnap { docs: Snap[]; metadata?: Meta }
interface DbError { code?: string; message?: string }
interface DocRef { set(v: Record<string, unknown>): Promise<unknown>; delete(): Promise<unknown> }
interface Query {
  get(): Promise<QuerySnap>;
  onSnapshot?(next: (s: QuerySnap) => void, error?: (e: DbError) => void): () => void;
}
export interface Db {
  collection(path: string): Query;
  doc(path: string): DocRef;
}

export interface Source {
  deck: Deck;
  /** null when the page runs outside Claude, or the database is unreachable */
  db: Db | null;
  /** decisions already saved, by card key */
  saved: Record<string, Decision>;
  /** true when the store could not confirm its copy in time, so cards may be missing */
  stale: boolean;
}

const within = <T>(p: Promise<T>, ms: number): Promise<T> =>
  Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(new Error('timeout')), ms))]);

async function localDeck(): Promise<Deck> {
  try {
    const res = await fetch('cards.json', { cache: 'no-store' });
    if (res.ok) {
      const deck = normalizeDeck(await res.json());
      if (deck) return deck;
    }
  } catch {
    /* fall through */
  }
  return sampleDeck();
}

/**
 * Reads a whole collection, waiting up to `ms` for the store to confirm it.
 * A first answer can come from a copy saved on an earlier visit; that copy
 * is used only if nothing fresher arrives in time.
 */
function readConfirmed(q: Query, ms: number): Promise<{ docs: Snap[]; stale: boolean }> {
  if (!q.onSnapshot) return within(q.get(), ms).then((s) => ({ docs: s.docs, stale: !!s.metadata?.fromCache }));
  return new Promise((resolve, reject) => {
    let latest: QuerySnap | null = null;
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stop();
      fn();
    };
    const timer = setTimeout(() => finish(() => (latest ? resolve({ docs: latest.docs, stale: true }) : reject(new Error('timeout')))), ms);
    const stop = q.onSnapshot!(
      (s) => {
        latest = s;
        if (!s.metadata?.fromCache) finish(() => resolve({ docs: s.docs, stale: false }));
      },
      (e) => finish(() => reject(e)),
    );
  });
}

export async function loadSource(): Promise<Source> {
  const use = (window as unknown as { claude?: { use?: (n: string) => Promise<unknown> } }).claude?.use;
  const db = use ? ((await within(use('db'), 8000).catch(() => null)) as Db | null) : null;
  if (!db) return { deck: await localDeck(), db: null, saved: {}, stale: false };
  try {
    const [prs, decisions] = await Promise.all([readConfirmed(db.collection('prs'), 10000), readConfirmed(db.collection('decisions'), 10000)]);
    const deck = normalizeDeck({ sample: false, prs: prs.docs.map((d) => d.data() ?? {}) });
    if (!deck || !deck.prs.length) return { deck: await localDeck(), db, saved: {}, stale: prs.stale };
    const saved: Record<string, Decision> = {};
    for (const d of decisions.docs) {
      const v = d.data() ?? {};
      if (!['merge', 'close', 'changes'].includes(String(v.action))) continue;
      const key = `${String(v.repo ?? '').toLowerCase()}#${Number(v.number)}`;
      saved[key] = { action: v.action as Decision['action'], note: String(v.note ?? ''), rev: String(v.rev ?? ''), sent: !!v.sent || !!v.done };
    }
    return { deck, db, saved, stale: prs.stale || decisions.stale };
  } catch {
    // the database answered but would not read: show the sample rather than nothing, and save nothing
    return { deck: await localDeck(), db: null, saved: {}, stale: true };
  }
}

const repoOf = (deck: Deck, pr: PR) => deck.projects.find((p) => p.id === pr.project)?.repo ?? pr.project;

/** The decision document Claude reads. */
export function decisionDoc(deck: Deck, pr: PR, d: Decision): Record<string, unknown> {
  return {
    repo: repoOf(deck, pr), number: pr.number, rev: pr.rev, title: pr.title, tier: pr.tier,
    action: d.action, note: d.note, sent: d.sent, done: false, result: '',
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Saves decisions so that each document has one write in flight at a time,
 * as the store requires. A burst of changes to one card (decide, undo,
 * decide again) collapses into the latest state. A transient failure is
 * retried once; anything else is reported.
 */
export class Saver {
  private chains = new Map<string, Promise<void>>();
  private latest = new Map<string, Record<string, unknown> | null>();

  constructor(private db: Db, private deck: Deck) {}

  /** Queue the card's current decision (or its removal). Resolves once it, or a later state, is stored. */
  save(pr: PR, d: Decision | null): Promise<void> {
    const path = `decisions/${docId(repoOf(this.deck, pr), pr.number)}`;
    this.latest.set(path, d ? decisionDoc(this.deck, pr, d) : null);
    const prev = this.chains.get(path) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(() => this.flush(path));
    this.chains.set(path, next);
    return next;
  }

  private async flush(path: string) {
    if (!this.latest.has(path)) return; // an earlier link already wrote the newest state
    const body = this.latest.get(path)!;
    this.latest.delete(path);
    const ref = this.db.doc(path);
    const write = () => (body ? ref.set(body) : ref.delete());
    try {
      await write();
    } catch (e) {
      if ((e as DbError)?.code !== 'unavailable') throw e;
      await sleep(300 + Math.random() * 700);
      await write();
    }
  }
}
