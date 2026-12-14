// Runs the built page with a stand-in for the artifact database and checks the
// contract in CLAUDE-INSTRUCTION.md: cards in prs/ become packs, decisions land
// in decisions/ unsent as he makes them, and become sent only when he sends.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const base = process.argv[2] ?? 'http://localhost:4173/';
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.addInitScript(() => {
  const docs = {
    'prs/me__app__7': { repo: 'me/app', number: 7, rev: 'aaa', state: 'open', title: 'Search remembers your last query', what: 'You land back where you were.', why: 'Small and visible.', kind: 'Joy', tier: 'uncommon', checks: 'pass', additions: 20, deletions: 3, files: 2 },
    'prs/me__app__8': { repo: 'me/app', number: 8, rev: 'bbb', state: 'merged', title: 'Already merged', tier: 'common', checks: 'pass' },
    'prs/me__site__2': { repo: 'me/site', number: 2, rev: 'ccc', state: 'open', title: 'Pages load before the fonts do', what: 'Text shows at once.', why: 'Faster first look.', kind: 'Speed', tier: 'common', checks: 'pass' },
  };
  window.__writes = [];
  const snap = (id, v) => ({ id, exists: true, data: () => v });
  const db = {
    collection: (path) => {
      const now = () => Object.entries(docs).filter(([k]) => k.startsWith(path + '/')).map(([k, v]) => snap(k.split('/')[1], v));
      return {
        get: async () => ({ docs: now(), metadata: { fromCache: false } }),
        // like the real store: an old cached copy first (missing the site card), then the confirmed one
        onSnapshot: (next) => {
          const t1 = setTimeout(() => next({ docs: now().filter((d) => !d.id.includes('site')), metadata: { fromCache: true } }), 5);
          const t2 = setTimeout(() => next({ docs: now(), metadata: { fromCache: false } }), 40);
          return () => { clearTimeout(t1); clearTimeout(t2); };
        },
      };
    },
    doc: (path) => ({
      set: async (v) => { docs[path] = v; window.__writes.push(['set', path, v.action, v.sent]); },
      delete: async () => { delete docs[path]; window.__writes.push(['delete', path]); },
    }),
  };
  window.claude = { use: async (name) => (name === 'db' ? db : null) };
});
await page.goto(base);
await page.waitForFunction(() => window.__deckowl, null, { timeout: 30000 });
const deck = await page.evaluate(() => { const d = window.__deckowl.store.deck; return { sample: d.sample, packs: d.projects.map((p) => p.name), cards: d.prs.map((p) => p.key) }; });
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
ok(!deck.sample, 'real cards replace the sample');
ok(JSON.stringify(deck.packs) === '["App","Site"]', 'one pack per repo, from the confirmed copy, not the stale cache: ' + deck.packs.join(', '));
ok(!deck.cards.includes('me/app#8'), 'merged PRs do not come back as cards');
const writes = await page.evaluate(async () => {
  const { store, game } = window.__deckowl;
  for (const p of store.deck.prs) store.see(p.key);
  store.decide('me/app#7', 'merge');
  store.decide('me/site#2', 'changes', 'Keep the old font as a fallback');
  store.undo();
  store.decide('me/site#2', 'close');
  await new Promise((r) => setTimeout(r, 120));
  const before = [...window.__writes];
  game.hud.openReview();
  document.querySelector('[data-go]').click();
  await new Promise((r) => setTimeout(r, 300));
  return { before, after: window.__writes.slice(before.length), phase: game.debug().phase };
});
ok(writes.before.length >= 2 && writes.before.length <= 4 && writes.before.at(-1)[2] === 'close' && writes.before.every((w) => w[0] === 'delete' || w[3] === false), 'decisions are saved unsent as he makes them, undo removes one');
ok(writes.after.length === 2 && writes.after.every((w) => w[3] === true), 'sending marks exactly the pending decisions as sent');
ok(writes.phase === 'dawn', 'all sent: day breaks');
ok(!errors.length, 'no page errors ' + errors.join(' | '));
await browser.close();
