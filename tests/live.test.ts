import { describe, expect, it } from 'vitest';
import { sampleDeck } from '../src/core/deck';
import { Saver, type Db } from '../src/core/live';
import type { Decision } from '../src/core/types';

/** A store that takes 10 ms per write and records overlap per document. */
function fakeDb(failFirst: string | null = null) {
  const docs = new Map<string, Record<string, unknown>>();
  const log: string[] = [];
  const inFlight = new Map<string, number>();
  let maxOverlap = 0;
  let failed = false;
  const op = async (path: string, what: string, fn: () => void) => {
    const n = (inFlight.get(path) ?? 0) + 1;
    inFlight.set(path, n);
    maxOverlap = Math.max(maxOverlap, n);
    await new Promise((r) => setTimeout(r, 10));
    inFlight.set(path, n - 1);
    if (failFirst && !failed) {
      failed = true;
      throw { code: failFirst };
    }
    fn();
    log.push(`${what} ${path}`);
  };
  const db: Db = {
    collection: () => ({ get: async () => ({ docs: [] }) }),
    doc: (path) => ({
      set: (v) => op(path, 'set', () => docs.set(path, v)),
      delete: () => op(path, 'delete', () => docs.delete(path)),
    }),
  };
  return { db, docs, log, overlap: () => maxOverlap };
}

const deck = sampleDeck();
const pr = deck.prs.find((p) => p.number === 2761)!;
const d = (action: Decision['action'], sent = false): Decision => ({ action, note: '', rev: pr.rev, sent });
const PATH = 'decisions/eu-sou-pixel__pilot__2761';

describe('Saver', () => {
  it('never has two writes in flight for one card, and lands on the latest state', async () => {
    const f = fakeDb();
    const s = new Saver(f.db, deck);
    const all = [s.save(pr, d('merge')), s.save(pr, null), s.save(pr, d('close')), s.save(pr, d('changes'))];
    await Promise.all(all);
    expect(f.overlap()).toBe(1);
    expect(f.docs.get(PATH)).toMatchObject({ action: 'changes', sent: false, done: false, repo: 'eu-sou-pixel/pilot', number: 2761 });
    expect(f.log.length).toBeLessThanOrEqual(2); // the burst collapses
  });
  it('a removal that comes last removes the document', async () => {
    const f = fakeDb();
    const s = new Saver(f.db, deck);
    await s.save(pr, d('merge'));
    await s.save(pr, null);
    expect(f.docs.has(PATH)).toBe(false);
  });
  it('retries once when the store is briefly unavailable', async () => {
    const f = fakeDb('unavailable');
    const s = new Saver(f.db, deck);
    await s.save(pr, d('merge', true));
    expect(f.docs.get(PATH)).toMatchObject({ action: 'merge', sent: true });
  });
  it('reports a full database instead of retrying', async () => {
    const f = fakeDb('quota_exceeded');
    const s = new Saver(f.db, deck);
    await expect(s.save(pr, d('merge'))).rejects.toMatchObject({ code: 'quota_exceeded' });
    // and the next change still goes through
    await s.save(pr, d('close'));
    expect(f.docs.get(PATH)).toMatchObject({ action: 'close' });
  });
});
