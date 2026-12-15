import { afterEach, describe, expect, it, vi } from 'vitest';
import { sampleDeck } from '../src/core/deck';
import { Saver } from '../src/core/live';
import type { Decision } from '../src/core/types';

/** A worker that takes 10 ms per request and records overlap per card. */
function fakeWorker(fail: number[] = []) {
  const saved = new Map<string, unknown>();
  const log: string[] = [];
  let inFlight = 0;
  let maxOverlap = 0;
  const failures = [...fail];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    inFlight++;
    maxOverlap = Math.max(maxOverlap, inFlight);
    await new Promise((r) => setTimeout(r, 10));
    inFlight--;
    const status = failures.shift();
    if (status) return new Response('{}', { status });
    expect((init.headers as Record<string, string>)['x-deckowl']).toBe('1');
    if (init.method === 'PUT') {
      const b = JSON.parse(String(init.body));
      saved.set(`${b.repo}#${b.number}`, b);
    } else saved.delete(new URL(url, 'http://x').searchParams.get('repo') + '#' + new URL(url, 'http://x').searchParams.get('number'));
    log.push(init.method!);
    return new Response('{"ok":true}', { status: 200 });
  });
  return { saved, log, overlap: () => maxOverlap };
}

const deck = sampleDeck();
const pr = deck.prs.find((p) => p.number === 2761)!;
const d = (action: Decision['action']): Decision => ({ action, note: '', rev: pr.rev, sent: false });
const KEY = 'eu-sou-pixel/pilot#2761';

afterEach(() => vi.unstubAllGlobals());

describe('Saver', () => {
  it('never has two requests in flight for one card, and lands on the latest state', async () => {
    const w = fakeWorker();
    const s = new Saver(deck);
    await Promise.all([s.save(pr, d('merge')), s.save(pr, null), s.save(pr, d('close')), s.save(pr, d('changes'))]);
    expect(w.overlap()).toBe(1);
    expect(w.saved.get(KEY)).toMatchObject({ action: 'changes', repo: 'eu-sou-pixel/pilot', number: 2761, rev: pr.rev });
    expect(w.log.length).toBeLessThanOrEqual(2); // the burst collapses
  });
  it('a removal that comes last removes it', async () => {
    const w = fakeWorker();
    const s = new Saver(deck);
    await s.save(pr, d('merge'));
    await s.save(pr, null);
    expect(w.saved.has(KEY)).toBe(false);
  });
  it('retries once when the worker has a bad moment', async () => {
    const w = fakeWorker([503]);
    await new Saver(deck).save(pr, d('merge'));
    expect(w.saved.get(KEY)).toMatchObject({ action: 'merge' });
  });
  it('reports a decision that was already sent, and the next change still goes through', async () => {
    const w = fakeWorker([409]);
    const s = new Saver(deck);
    await expect(s.save(pr, d('merge'))).rejects.toMatchObject({ status: 409 });
    await s.save(pr, d('close'));
    expect(w.saved.get(KEY)).toMatchObject({ action: 'close' });
  });
});
