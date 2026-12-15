// One command, run on your own computer: puts DeckOwl live on Cloudflare.
//
//   npm run deploy                                  -> https://deckowl.<your-account>.workers.dev
//   npm run deploy -- --domain deckowl.example.com  -> your own subdomain (the zone must be on Cloudflare)
//
// The first run signs you in to Cloudflare in the browser, then walks you
// through making the GitHub sign-in app (one form on github.com). Later runs
// only build and upload.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const at = args.indexOf('--domain');
const domain = at >= 0 ? (args[at + 1] ?? '') : '';
const allowedLogins = (readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8').match(/"ALLOWED_LOGINS":\s*"([^"]*)"/) ?? [])[1] ?? '';
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };

function run(cmd, cmdArgs, opts = {}) {
  const r = spawnSync(cmd, cmdArgs, { env, encoding: 'utf8', stdio: opts.capture ? ['inherit', 'pipe', 'pipe'] : 'inherit', input: opts.input, shell: process.platform === 'win32' });
  if (opts.input !== undefined) return r;
  if (r.status !== 0 && !opts.allowFail) {
    console.error(`\n${cmd} ${cmdArgs.join(' ')} failed.`);
    if (opts.capture) console.error(r.stdout, r.stderr);
    process.exit(r.status ?? 1);
  }
  return r;
}
const wrangler = (a, o) => run('npx', ['wrangler', ...a], o);

function putSecret(name, value) {
  const r = spawnSync('npx', ['wrangler', 'secret', 'put', name], { env, input: value, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], shell: process.platform === 'win32' });
  if (r.status !== 0) {
    console.error(`Could not save ${name}:\n${r.stdout}${r.stderr}`);
    process.exit(1);
  }
}

// one reader for every question; lines typed or pasted ahead of a question wait in a queue
let rl = null;
let hiding = false;
const lines = [];
const waiting = [];
function ask(question, hidden = false) {
  if (!rl) {
    rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const write = rl._writeToOutput.bind(rl);
    // while hiding, echo a star for each key instead of what he types
    rl._writeToOutput = (s) => write(!hiding || s.includes('Client') || s === '\r\n' || s === '\n' ? s : '*');
    rl.on('line', (l) => (waiting.length ? waiting.shift()(l.trim()) : lines.push(l.trim())));
  }
  hiding = hidden;
  process.stdout.write(question);
  return new Promise((resolve) => {
    const done = (v) => {
      hiding = false;
      resolve(v);
    };
    lines.length ? done(lines.shift()) : waiting.push(done);
  });
}

// 1. Cloudflare sign-in
const who = wrangler(['whoami'], { capture: true, allowFail: true });
if (who.status !== 0 || /not authenticated/i.test(who.stdout + who.stderr)) {
  console.log('Signing you in to Cloudflare in the browser...');
  wrangler(['login']);
}

// 2. Build and upload
console.log('\nBuilding...');
run('npm', ['run', 'build']);
console.log('\nUploading...');
const deploy = wrangler(['deploy', ...(domain ? ['--domain', domain] : [])], { capture: true });
process.stdout.write(deploy.stdout);
const url = domain ? `https://${domain}` : (deploy.stdout.match(/https:\/\/[\w.-]+\.workers\.dev/) ?? [])[0];
if (!url) {
  console.error('Uploaded, but the address was not in the output above. Find it in the Cloudflare dashboard under Workers.');
  process.exit(1);
}

// 3. Secrets: the GitHub sign-in app, once
const listed = wrangler(['secret', 'list', '--format', 'json'], { capture: true, allowFail: true });
let names = [];
try {
  names = JSON.parse(listed.stdout).map((s) => s.name);
} catch { /* first deploy: none yet */ }

if (!names.includes('SESSION_SECRET')) putSecret('SESSION_SECRET', randomBytes(48).toString('base64url'));

if (!names.includes('GITHUB_CLIENT_ID') || !names.includes('GITHUB_CLIENT_SECRET') || args.includes('--reset-github')) {
  console.log(`
One-time step: make the GitHub sign-in app.

  1. Open  https://github.com/settings/applications/new
  2. Fill in:
       Application name            DeckOwl
       Homepage URL                ${url}
       Authorization callback URL  ${url}/auth/callback
  3. Press "Register application", then "Generate a new client secret".
`);
  const id = await ask('Client ID: ');
  const secret = await ask('Client secret (hidden): ', true);
  if (!id || !secret) {
    rl.close();
    console.error('Both are needed. Run npm run deploy again when you have them.');
    process.exit(1);
  }
  rl.close();
  putSecret('GITHUB_CLIENT_ID', id);
  putSecret('GITHUB_CLIENT_SECRET', secret);
}

console.log(`
DeckOwl is live:  ${url}
Sign in with GitHub there. ${allowedLogins ? `Only ${allowedLogins} (ALLOWED_LOGINS in wrangler.jsonc) gets in.` : 'Anyone with a GitHub account gets their own deck of their own PRs (set ALLOWED_LOGINS in wrangler.jsonc to limit who).'}
If your PRs live in GitHub organizations that restrict apps, GitHub asks you to grant DeckOwl access to them on the sign-in screen.
`);
