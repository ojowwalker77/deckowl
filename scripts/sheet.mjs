// Screenshot of the dev art sheet. node scripts/sheet.mjs "<query>" out.png [w] [h]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const [query = '', out = 'shots/sheet.png', w = '1300', h = '1150'] = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: 2 });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => m.type() === 'error' && console.log('[error]', m.text().slice(0, 300)));
await page.goto('http://localhost:5173/lab.html?dpr=2&' + query);
await page.waitForTimeout(3500);
await page.screenshot({ path: out });
await browser.close();
