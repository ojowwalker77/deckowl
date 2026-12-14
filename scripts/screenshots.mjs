// Drives the real page like a thumb would and saves a screenshot at each beat.
// node scripts/flow.mjs [baseUrl] [outDir] [phone|desktop]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const [base = 'http://localhost:5173/', out = 'shots', device = 'phone'] = process.argv.slice(2);
const phone = device === 'phone';
const size = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: size, deviceScaleFactor: 2, hasTouch: phone, isMobile: phone });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 400)); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
await page.goto(base + '?dpr=2');
await page.waitForFunction(() => window.__deckowl, null, { timeout: 20000 });
await page.evaluate(() => window.__deckowl.stage.manual());
const adv = (sec) => page.evaluate((s) => window.__deckowl.stage.advance(s), sec);
const shot = async (name, wait = 0) => { await adv(Math.max(wait, 16) / 1000); await page.waitForTimeout(60); await page.screenshot({ path: `${out}/${device}-${name.replace(/[^a-z0-9-]+/gi, '_')}.png` }); console.log('shot', name, JSON.stringify(await page.evaluate(() => window.__deckowl.game.debug()))); };
const state = () => page.evaluate(() => window.__deckowl.game.debug());
const until = async (fn, arg) => { for (let i = 0; i < 200; i++) { if (await page.evaluate(fn, arg)) return; await adv(0.1); } throw new Error('timed out waiting: ' + fn); };
const c = await page.evaluate(() => { const s = window.__deckowl.stage; return { x: s.center.x, y: s.center.y, u: s.pxPerUnit }; });
const swipe = async (dx, dy, steps = 8, hold = false) => {
  await page.mouse.move(c.x - dx * 0.1, c.y - dy * 0.1);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) { await page.mouse.move(c.x - dx * 0.1 + (dx * i) / steps, c.y - dy * 0.1 + (dy * i) / steps); await adv(0.016); }
  if (!hold) await page.mouse.up();
};
const decide = async (dir) => { await until(() => window.__deckowl.game.debug().cardState === 'ready'); await swipe(dir * c.u * 0.5, 0); };
const tapCard = async () => { await page.mouse.click(c.x, c.y); };

await shot('01-sealed', 1200);
// tear halfway and hold, to see the strip
await page.mouse.move(c.x - c.u * 0.4, c.y - c.u * 0.5);
await page.mouse.down();
for (let i = 1; i <= 10; i++) { await page.mouse.move(c.x - c.u * 0.4 + c.u * 0.045 * i, c.y - c.u * 0.5); await adv(0.02); }
await shot('02-tearing', 200);
for (let i = 10; i <= 24; i++) { await page.mouse.move(c.x - c.u * 0.4 + c.u * 0.045 * i, c.y - c.u * 0.5); await adv(0.016); }
await page.mouse.up();
await shot('03-opening', 620);
await until(() => window.__deckowl.game.debug().cardState === 'ready');
await shot('04-common', 700);
// drag right and hold: the merge verdict
await swipe(c.u * 0.36, -8, 8, true);
await shot('05-merging', 150);
await page.mouse.up();
await shot('06-next', 900);
// work through the pack until something glows
let glow = 0;
for (let i = 0; i < 40; i++) {
  await until(() => ['ready', 'facedown'].includes(window.__deckowl.game.debug().cardState) || window.__deckowl.game.debug().phase !== 'cards');
  const s = await state();
  if (s.phase !== 'cards') break;
  if (s.cardState === 'facedown') {
    glow++;
    const rank = await page.evaluate((k) => window.__deckowl.store.byKey(k).rank, s.card);
    if (glow === 1) await shot('07-glowing', 700);
    await tapCard();
    if (rank === 5) { await shot('09a-legendary-charge', 900); await shot('09-legendary-burst', 750); await shot('10-legendary', 2600); await swipe(0, -c.u * 0.45, 8, true); await shot('11-sendback-drag', 120); await page.mouse.up(); await shot('12-sendback-sheet', 600); await page.fill('#note', 'Seed it with two clients, not one.'); await page.click('[data-sendback]'); continue; }
    if (rank === 4 && glow < 9) { await until(() => window.__deckowl.game.debug().cardState === 'ready'); await shot('08-epic-' + s.card, 900); }
    if (rank === 3 && glow === 1) { await until(() => window.__deckowl.game.debug().cardState === 'ready'); await shot('07b-rare', 600); }
  }
  const can = await page.evaluate((k) => { const st = window.__deckowl.store; return st.canMerge(st.byKey(k)); }, s.card);
  await decide(can ? (i % 5 === 3 ? -1 : 1) : -1);
  if (i === 2) await shot('06b-closing', 260);
}
await page.waitForTimeout(700);
await shot('13-summary', 1500);
await page.click('[data-next]');
await shot('14-second-pack', 1300);
await page.mouse.click(c.x, c.y);
await until(() => window.__deckowl.game.debug().phase === 'cards');
for (let i = 0; i < 40; i++) {
  await until(() => ['ready', 'facedown'].includes(window.__deckowl.game.debug().cardState) || window.__deckowl.game.debug().phase !== 'cards');
  const s = await state();
  if (s.phase !== 'cards') break;
  if (s.cardState === 'facedown') await tapCard();
  const can = await page.evaluate((k) => { const st = window.__deckowl.store; return st.canMerge(st.byKey(k)); }, s.card);
  await decide(can ? 1 : -1);
}
await page.waitForTimeout(700);
await shot('15-summary-2', 1500);
await page.click('[data-review]');
await shot('16-review', 700);
await page.click('[data-go]');
await page.waitForTimeout(600);
await shot('17-dawn', 4200);
console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no console errors');
await browser.close();
