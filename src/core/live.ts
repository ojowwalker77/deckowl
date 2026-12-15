import type { Decision, Deck, PR } from './types';
import { normalizeDeck, sampleDeck } from './deck';

// The page's only connection to the outside: the DeckOwl worker (worker/).
//   GET    /api/deck      his open PRs as cards, and his saved decisions
//   PUT    /api/decision  save one unsent decision
//   DELETE /api/decision  take one back
//   POST   /api/send      apply every unsent decision on GitHub
// Served anywhere else (vite dev, a file), the page plays the sample cards.

export interface SendResult {
  repo: string;
  number: number;
  action: string;
  ok: boolean;
  /** why it did not happen, in his words, when ok is false */
  message: string;
}

export interface Source {
  deck: Deck;
  /** true when the worker answered: decisions are saved there and sending applies them */
  live: boolean;
  login: string;
  /** decisions already saved, by card key */
  saved: Record<string, Decision>;
}

const HEADERS = { 'content-type': 'application/json', 'x-deckowl': '1' };

async function sample(): Promise<Source> {
  try {
    const res = await fetch('cards.json', { cache: 'no-store' });
    if (res.ok) {
      const deck = normalizeDeck(await res.json());
      if (deck) return { deck, live: false, login: '', saved: {} };
    }
  } catch {
    /* fall through */
  }
  return { deck: sampleDeck(), live: false, login: '', saved: {} };
}

/** Thrown when the worker is there but could not load the deck; the UI shows `message`. */
export class LoadError extends Error {}

export async function loadSource(): Promise<Source> {
  let res: Response;
  try {
    res = await fetch('/api/deck', { credentials: 'same-origin', headers: { accept: 'application/json' }, cache: 'no-store' });
  } catch {
    return sample();
  }
  if (res.status === 401) {
    location.assign('/');
    return new Promise(() => {}); // the sign-in page takes over
  }
  if (res.status === 404 || !(res.headers.get('content-type') ?? '').includes('json')) return sample();
  const body = (await res.json().catch(() => null)) as { login?: string; prs?: unknown[]; decisions?: Record<string, unknown>[]; error?: string } | null;
  if (!res.ok || !body) throw new LoadError(body?.error ?? 'Your pull requests could not be loaded. Reload to try again.');
  const deck = normalizeDeck({ sample: false, prs: body.prs ?? [] }) ?? { sample: false, projects: [], prs: [] };
  const saved: Record<string, Decision> = {};
  for (const v of body.decisions ?? []) {
    if (!['merge', 'close', 'changes'].includes(String(v.action))) continue;
    saved[`${String(v.repo).toLowerCase()}#${Number(v.number)}`] = { action: v.action as Decision['action'], note: String(v.note ?? ''), rev: String(v.rev ?? ''), sent: !!v.sent };
  }
  return { deck, live: true, login: String(body.login ?? ''), saved };
}

const repoOf = (deck: Deck, pr: PR) => deck.projects.find((p) => p.id === pr.project)?.repo ?? pr.project;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class SaveError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/**
 * Saves decisions so that each card has one request in flight at a time.
 * A burst of changes to one card (decide, undo, decide again) collapses
 * into the latest state. A network failure or server error is retried once.
 */
export class Saver {
  private chains = new Map<string, Promise<void>>();
  private latest = new Map<string, { pr: PR; d: Decision | null }>();

  constructor(private deck: Deck) {}

  save(pr: PR, d: Decision | null): Promise<void> {
    this.latest.set(pr.key, { pr, d });
    const prev = this.chains.get(pr.key) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(() => this.flush(pr.key));
    this.chains.set(pr.key, next);
    return next;
  }

  /** Resolves once every queued save has finished, successfully or not. */
  settled(): Promise<void> {
    return Promise.all([...this.chains.values()].map((c) => c.catch(() => {}))).then(() => {});
  }

  private async flush(key: string) {
    const item = this.latest.get(key);
    if (!item) return; // an earlier link already wrote the newest state
    this.latest.delete(key);
    const { pr, d } = item;
    const repo = repoOf(this.deck, pr);
    const call = () =>
      d
        ? fetch('/api/decision', { method: 'PUT', headers: HEADERS, credentials: 'same-origin', body: JSON.stringify({ repo, number: pr.number, rev: pr.rev, action: d.action, note: d.note }) })
        : fetch(`/api/decision?repo=${encodeURIComponent(repo)}&number=${pr.number}`, { method: 'DELETE', headers: HEADERS, credentials: 'same-origin' });
    let res: Response | null = null;
    try {
      res = await call();
    } catch {
      res = null;
    }
    if (!res || res.status >= 500) {
      await sleep(300 + Math.random() * 700);
      res = await call();
    }
    if (!res.ok) throw new SaveError(res.status, res.status === 409 ? 'That one was already sent.' : 'That decision was not saved. Try it again.');
  }
}

export async function sendAll(): Promise<SendResult[]> {
  const res = await fetch('/api/send', { method: 'POST', headers: HEADERS, credentials: 'same-origin' });
  if (!res.ok) throw new SaveError(res.status, 'Nothing was sent: GitHub could not be reached. Try again.');
  return ((await res.json()) as { results: SendResult[] }).results;
}
