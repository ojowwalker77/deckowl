import type { Decision, Deck, PR } from '../types';
import { docId, normalizeDeck, sampleDeck } from './deck';

// The artifact's database is the meeting point:
//   prs/<id>        one card per PR, written by whichever Claude session opened it
//   decisions/<id>  what he decided; Claude applies the sent ones on GitHub
// See CLAUDE-INSTRUCTION.md for the other side of this contract.

interface Snap { id: string; exists?: boolean; data(): Record<string, unknown> }
interface QuerySnap { docs: Snap[] }
interface DocRef { set(v: Record<string, unknown>): Promise<unknown>; delete(): Promise<unknown> }
export interface Db {
  collection(path: string): { get(): Promise<QuerySnap> };
  doc(path: string): DocRef;
}

export interface Source {
  deck: Deck;
  /** null when the page runs outside Claude, or the database is unreachable */
  db: Db | null;
  /** decisions already saved, by card key */
  saved: Record<string, Decision>;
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

export async function loadSource(): Promise<Source> {
  const use = (window as unknown as { claude?: { use?: (n: string) => Promise<unknown> } }).claude?.use;
  const db = use ? ((await within(use('db'), 8000).catch(() => null)) as Db | null) : null;
  if (!db) return { deck: await localDeck(), db: null, saved: {} };
  try {
    const [prs, decisions] = await within(Promise.all([db.collection('prs').get(), db.collection('decisions').get()]), 10000);
    const deck = normalizeDeck({ sample: false, prs: prs.docs.map((d) => d.data()) });
    if (!deck || !deck.prs.length) return { deck: await localDeck(), db, saved: {} };
    const saved: Record<string, Decision> = {};
    for (const d of decisions.docs) {
      const v = d.data();
      const repo = String(v.repo ?? '').toLowerCase();
      const key = `${repo}#${Number(v.number)}`;
      saved[key] = { action: v.action as Decision['action'], note: String(v.note ?? ''), rev: String(v.rev ?? ''), sent: !!v.sent || !!v.done };
    }
    return { deck, db, saved };
  } catch {
    // the database answered but would not read: show the sample rather than nothing
    return { deck: await localDeck(), db: null, saved: {} };
  }
}

const repoOf = (deck: Deck, pr: PR) => deck.projects.find((p) => p.id === pr.project)?.repo ?? pr.project;

/** Saves one decision, or removes it when he takes it back. Sent decisions are what Claude applies. */
export function saveDecision(db: Db, deck: Deck, pr: PR, d: Decision | null): Promise<unknown> {
  const repo = repoOf(deck, pr);
  const ref = db.doc(`decisions/${docId(repo, pr.number)}`);
  if (!d) return ref.delete();
  return ref.set({
    repo, number: pr.number, rev: pr.rev, title: pr.title, tier: pr.tier,
    action: d.action, note: d.note, sent: d.sent, done: false, result: '',
  });
}
