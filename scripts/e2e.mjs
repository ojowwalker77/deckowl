// End to end, the way he uses it: the real worker (wrangler dev, in workerd)
// in front of a stand-in GitHub, driven by a browser.
// npm run e2e   (builds first; needs nothing on the network)
import { spawn } from 'node:child_process';
import { writeFileSync, rmSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const GH = 'http://127.0.0.1:8790';
const APP = 'http://localhost:8787';
let failed = 0;
const ok = (c, m) => {
  console.log((c ? 'ok   ' : 'FAIL ') + m);
  if (!c) failed++;
};

writeFileSync('.dev.vars.e2e', `GITHUB_CLIENT_ID=test-id\nGITHUB_CLIENT_SECRET=test-secret\nSESSION_SECRET=${'s'.repeat(48)}\n`);
rmSync('.wrangler/state/e2e', { recursive: true, force: true });
const procs = [
  spawn('node', ['scripts/fake-github.mjs', '8790'], { stdio: 'ignore', detached: true }),
  spawn('npx', ['wrangler', 'dev', '--port', '8787', '--ip', '127.0.0.1', '--env-file', '.dev.vars.e2e', '--persist-to', '.wrangler/state/e2e', '--var', `GITHUB_API:${GH}`, '--var', `GITHUB_WEB:${GH}`, '--show-interactive-dev-session=false'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true, // its own process group, so stopping it also stops workerd
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false', NO_PROXY: 'localhost,127.0.0.1', no_proxy: 'localhost,127.0.0.1' },
  }),
];
let log = '';
procs[1].stdout.on('data', (d) => (log += d));
procs[1].stderr.on('data', (d) => (log += d));
const stop = () =>
  procs.forEach((p) => {
    try {
      process.kill(-p.pid, 'SIGTERM');
    } catch { /* already gone */ }
  });
process.on('exit', stop);

const gh = (path, body) => fetch(GH + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}).then((r) => r.json());

try {
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(APP + '/api/me')).status === 401) break;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  ok((await fetch(APP + '/api/deck')).status === 401, 'signed out: the API answers 401');
  const script = readdirSync('dist/assets').find((f) => f.endsWith('.js'));
  const scriptRes = await fetch(`${APP}/assets/${script}`);
  ok(scriptRes.status === 401, 'signed out: the app itself is not served');

  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(APP + '/');
  ok(await page.getByText('Sign in with GitHub').isVisible(), 'signed out: a sign-in page');
  ok((await fetch(APP + '/signin/felt.webp')).status === 200, 'signed out: the sign-in page can load its felt and type');
  if (process.env.SHOTS) await page.screenshot({ path: 'shots/signin.png' });
  await page.getByText('Sign in with GitHub').click();
  await page.waitForFunction(() => window.__deckowl, null, { timeout: 60000 });
  const cached = await page.evaluate(async (s) => (await fetch(`/assets/${s}`)).headers.get('cache-control'), script);
  ok(/immutable/.test(cached ?? ''), 'signed in: build files are cached for good');
  const deck = await page.evaluate(() => {
    const { session } = window.__deckowl;
    return { mode: session.mode, login: session.login, packs: session.deck.projects.map((p) => p.name), cards: session.deck.prs.map((p) => `${p.key} ${p.tier} ${p.checks}${p.conflict ? ' conflict' : ''}${p.guessed ? ' guessed' : ''}`) };
  });
  ok(deck.mode === 'live' && deck.login === 'ojowwalker77', 'signed in through GitHub: live mode as ' + deck.login);
  ok(JSON.stringify(deck.packs) === '["Site","App"]', 'one pack per repo, best card first: ' + deck.packs.join(', '));
  ok(deck.cards.includes('me/app#8 common fail guessed'), 'a PR without a DeckOwl block still becomes a card');
  ok(deck.cards.includes('me/app#9 uncommon pass conflict'), 'a conflicting PR is marked');

  // decide on everything, then reload: the worker kept it
  await page.evaluate(async () => {
    const { store } = window.__deckowl;
    for (const p of store.deck.prs) store.see(p.key);
    store.decide('me/app#7', 'merge');
    store.decide('me/app#8', 'close');
    store.decide('me/site#2', 'changes', 'Keep the old font as a fallback');
    store.decide('me/site#3', 'merge');
    store.decide('me/app#9', 'close');
    store.undo(); // takes back the close on #9
    await new Promise((r) => setTimeout(r, 1500));
  });
  ok(!(await page.evaluate(() => window.__deckowl.store.decide('me/app#9', 'merge'))), 'a conflicting PR cannot be merged');
  await page.reload();
  await page.waitForFunction(() => window.__deckowl, null, { timeout: 60000 });
  const kept = await page.evaluate(() => [...window.__deckowl.store.decisions].map(([k, d]) => `${k}:${d.action}:${d.sent}`).sort());
  ok(JSON.stringify(kept) === JSON.stringify(['me/app#7:merge:false', 'me/app#8:close:false', 'me/site#2:changes:false', 'me/site#3:merge:false']), 'decisions survive a reload, unsent, and the undo stuck: ' + kept.join(' '));
  ok((await gh('/__calls')).every((c) => !/merge|PATCH|comments/.test(c)), 'nothing reached GitHub before Send');

  const forged = await page.evaluate(() => fetch('/api/send', { method: 'POST' }).then((r) => r.status));
  ok(forged === 403, 'a request without the page header is refused (403)');

  const outcome = await page.evaluate(() => window.__deckowl.session.send());
  const calls = await gh('/__calls');
  ok(calls.includes('POST /graphql ready') && calls.includes('PUT /repos/me/app/pulls/7/merge squash'), 'merge: the draft is marked ready, then squash-merged at the decided commit');
  ok(calls.includes('PATCH /repos/me/app/pulls/8 closed'), 'close: closed on GitHub');
  ok(calls.includes('POST /repos/me/site/issues/2/comments') && calls.includes('POST /repos/me/site/issues/2/labels'), 'send back: his note is posted and the PR is labelled');
  ok(outcome.done === 3 && outcome.refused.length === 1 && /would not merge/.test(outcome.refused[0].message), 'a refused merge is reported: ' + outcome.refused.map((r) => r.message).join());
  const back = await page.evaluate(() => {
    const { store } = window.__deckowl;
    return { decided: store.decisions.has('me/site#3'), note: store.byKey('me/site#3').note };
  });
  ok(!back.decided && back.note.includes('would not merge'), 'the refused card is back in his hand with the reason on it');

  await page.reload();
  await page.waitForFunction(() => window.__deckowl, null, { timeout: 60000 });
  const after = await page.evaluate(() => {
    const { store, session } = window.__deckowl;
    return { cards: session.deck.prs.map((p) => p.key).sort(), sentBack: store.decisions.get('me/site#2'), note: store.byKey('me/site#3').note };
  });
  ok(JSON.stringify(after.cards) === '["me/app#9","me/site#2","me/site#3"]', 'merged and closed PRs leave the deck: ' + after.cards.join(' '));
  ok(after.sentBack?.sent === true, 'the sent-back card stays decided until it is reworked');
  ok(after.note.includes('would not merge'), 'the reason stays on the refused card after a reload');

  // he decides, then Claude pushes a new revision before he sends
  await page.evaluate(async () => {
    const { store } = window.__deckowl;
    store.see('me/site#3');
    store.decide('me/site#3', 'close');
    await new Promise((r) => setTimeout(r, 1000));
  });
  await gh('/__state', { moveHead: 'me/site#3' });
  const moved = await page.evaluate(() => window.__deckowl.session.send());
  ok(moved.refused.length === 1 && /changed after you decided/.test(moved.refused[0].message) && !(await gh('/__calls')).includes('PATCH /repos/me/site/pulls/3 closed'), 'a PR that changed after he decided is left alone');

  // someone else's GitHub account: their own session and their own deck, none of his decisions
  await gh('/__state', { login: 'someone-else' });
  const other = await browser.newContext();
  const p2 = await other.newPage();
  await p2.goto(APP + '/login');
  ok((await p2.context().cookies()).some((c) => c.name === '__Host-deckowl'), 'another GitHub account gets its own session');
  const me2 = await p2.evaluate(() => fetch('/api/me').then((r) => r.json()));
  ok(me2.login === 'someone-else', 'signed in as themselves: ' + me2.login);
  const deck2 = await p2.evaluate(() => fetch('/api/deck').then((r) => r.json()));
  ok(deck2.login === 'someone-else' && deck2.decisions.length === 0, 'their deck carries none of his decisions');
  const mine = await page.evaluate(() => fetch('/api/deck').then((r) => r.json()));
  ok(mine.login === 'ojowwalker77' && mine.decisions.some((d) => d.key === 'me/site#2'), 'his session and decisions are untouched');

  ok(errors.length === 0, 'no page errors ' + errors.join(' | '));
  await browser.close();
} catch (e) {
  failed++;
  console.log('FAIL', e.message);
  console.log(log.slice(-3000));
} finally {
  stop();
  rmSync('.dev.vars.e2e', { force: true });
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
