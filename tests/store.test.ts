import { describe, expect, it } from 'vitest';
import { docId, normalizeDeck, sampleDeck } from '../src/data/deck';
import { decisionsPayload, decisionsText, Store } from '../src/state/store';

class Mem {
  data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
}

const P = 'eu-sou-pixel/pilot';
const C = 'kiwi-init/channels';
const fresh = () => new Store(sampleDeck(), new Mem());
const seenAll = (s: Store) => s.deck.prs.forEach((p) => s.see(p.key));

describe('normalizeDeck', () => {
  it('reads the bundled sample, one pack per repo, best pack first', () => {
    const n = sampleDeck();
    expect(n.projects.map((p) => p.repo)).toEqual(['kiwi-init/channels', 'eu-sou-pixel/pilot']);
    expect(n.projects.map((p) => p.name)).toEqual(['Channels', 'Pilot']);
    expect(n.prs).toHaveLength(34);
    expect(n.sample).toBe(true);
  });
  it('never lets an unknown check state merge, and drops cards it cannot place', () => {
    const n = normalizeDeck({
      prs: [
        { repo: 'me/app', number: 1, title: 'ok', checks: 'green', tier: 'mythic', rev: 'abc' },
        { repo: 'not a repo', number: 2, title: 'orphan' },
        { repo: 'me/app', number: 0, title: 'no number' },
        { repo: 'me/app', number: 1, title: 'duplicate' },
        { repo: 'me/app', number: 3, title: 'merged already', state: 'merged' },
        { repo: 'javascript:alert(1)/x', number: 4, title: 'bad repo' },
      ],
    })!;
    expect(n.prs).toHaveLength(1);
    expect(n.prs[0]).toMatchObject({ key: 'me/app#1', checks: 'running', tier: 'common', rev: 'abc' });
    expect(n.projects).toEqual([{ id: 'me/app', name: 'App', repo: 'me/app' }]);
    expect(n.sample).toBe(false);
  });
  it('gives each card a database id that is safe as a path segment', () => {
    expect(docId('Eu-Sou-Pixel/pilot', 2745)).toBe('eu-sou-pixel__pilot__2745');
  });
});

describe('Store', () => {
  it('deals commons first and the legendary last', () => {
    const q = fresh().queue(P);
    expect(q[0].rank).toBe(1);
    expect(q[q.length - 1].tier).toBe('legendary');
  });
  it('refuses a decision on a card he has not seen', () => {
    const s = fresh();
    const k = s.queue(P)[0].key;
    expect(s.decide(k, 'merge')).toBe(false);
    s.see(k);
    expect(s.decide(k, 'merge')).toBe(true);
  });
  it('refuses to merge a card whose checks did not pass', () => {
    const s = fresh();
    seenAll(s);
    const failing = s.deck.prs.find((p) => p.checks === 'fail')!;
    const running = s.deck.prs.find((p) => p.checks === 'running')!;
    expect(s.decide(failing.key, 'merge')).toBe(false);
    expect(s.decide(running.key, 'merge')).toBe(false);
    expect(s.decide(failing.key, 'changes', 'fix the test')).toBe(true);
  });
  it('undo puts the card back on top of the pack', () => {
    const s = fresh();
    seenAll(s);
    const [a, b] = s.queue(P);
    s.decide(a.key, 'close');
    expect(s.queue(P)[0].key).toBe(b.key);
    expect(s.undo()?.key).toBe(a.key);
    expect(s.queue(P)[0].key).toBe(a.key);
    expect(s.decisions.has(a.key)).toBe(false);
  });
  it('reopen brings a decided card back first, and undo restores the decision', () => {
    const s = fresh();
    seenAll(s);
    const q = s.queue(P);
    s.decide(q[0].key, 'merge');
    s.decide(q[1].key, 'merge');
    s.reopen(q[0].key);
    expect(s.queue(P)[0].key).toBe(q[0].key);
    s.undo();
    expect(s.decisions.get(q[0].key)?.action).toBe('merge');
  });
  it('sent decisions are final', () => {
    const s = fresh();
    seenAll(s);
    const k = s.queue(P)[0].key;
    s.decide(k, 'merge');
    s.markSent();
    expect(s.decide(k, 'close')).toBe(false);
    expect(s.reopen(k)).toBe(false);
    expect(s.pending()).toHaveLength(0);
  });
  it('survives a reload, and a decision on an older revision no longer counts', () => {
    const mem = new Mem();
    const a = new Store(sampleDeck(), mem);
    seenAll(a);
    const k = a.queue(C)[0].key;
    a.open(C);
    a.decide(k, 'changes', 'smaller please');
    const b = new Store(sampleDeck(), mem);
    expect(b.decisions.get(k)).toMatchObject({ action: 'changes', note: 'smaller please', sent: false });
    expect(b.opened.has(C)).toBe(true);
    const reworked = sampleDeck();
    reworked.prs.find((p) => p.key === k)!.rev = 'new-revision';
    expect(new Store(reworked, mem).decisions.has(k)).toBe(false);
  });
  it('reports each decision change so it can be saved for Claude', () => {
    const s = fresh();
    seenAll(s);
    const seen: string[] = [];
    s.onDecision = (pr, d) => seen.push(`${pr.number}:${d?.action ?? 'none'}`);
    const k = s.queue(P)[0];
    s.decide(k.key, 'close');
    s.undo();
    expect(seen).toEqual([`${k.number}:close`, `${k.number}:none`]);
  });
  it('the message names every decision, its repo, and any note', () => {
    const s = fresh();
    seenAll(s);
    const [a, b] = s.queue(P);
    s.decide(a.key, 'merge');
    s.decide(b.key, 'changes', 'add a test');
    const text = decisionsText(s.deck, s.pending());
    expect(text).toContain(`Merge: eu-sou-pixel/pilot #${a.number}`);
    expect(text).toContain(`Request changes: eu-sou-pixel/pilot #${b.number}`);
    expect(text).toContain('Change wanted: add a test');
    expect(text).toContain('SAMPLE DATA');
    const payload = decisionsPayload(s.deck, s.pending());
    expect(payload.decisions).toHaveLength(2);
    expect(payload.decisions[1]).toMatchObject({ repo: 'eu-sou-pixel/pilot', action: 'changes', note: 'add a test' });
  });
});
