import { toCard } from './cards';
import { Decks, type StoredDecision } from './decks';
import { GitHub, GitHubError } from './github';
import { cookie, randomToken, readCookie, same, seal, unseal, type SessionData } from './session';

export { Decks };

export interface Env {
  ASSETS: Fetcher;
  DECKS: DurableObjectNamespace<Decks>;
  /** optional: comma-separated GitHub logins allowed in. Empty: anyone with a GitHub account, each with their own deck. */
  ALLOWED_LOGINS?: string;
  GITHUB_API: string;
  GITHUB_WEB: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  SESSION_SECRET?: string;
}

const SESSION = '__Host-deckowl';
const STATE = '__Host-deckowl-state';
const MONTH = 60 * 60 * 24 * 30;
const LABEL = 'deckowl: changes';

const SECURITY: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'x-frame-options': 'DENY',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

function withHeaders(res: Response, extra: Record<string, string> = {}): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries({ ...SECURITY, ...extra })) out.headers.set(k, v);
  if ((out.headers.get('content-type') ?? '').includes('text/html')) {
    out.headers.set('content-security-policy', CSP);
    out.headers.set('cache-control', 'no-store');
  }
  return out;
}

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  withHeaders(new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } }));

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function page(title: string, body: string, status = 200, headers: Record<string, string> = {}): Response {
  return withHeaders(
    new Response(
      `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0d1d12"><title>${esc(title)}</title>
<style>
@font-face{font-family:Print;src:url(/signin/print.woff2) format("woff2");font-display:swap}
@font-face{font-family:Body;src:url(/signin/body.woff2) format("woff2");font-display:swap}
html,body{margin:0;height:100%;color:#f2e8d2;font:500 17px/1.4 Body,"Segoe UI",system-ui,sans-serif;
  background:radial-gradient(ellipse at 50% 42%,rgba(6,16,9,.15),rgba(6,16,9,.85) 75%),url(/signin/felt.webp) center/cover,#0d1d12}
main{min-height:100%;display:grid;place-items:center;text-align:center;padding:24px;box-sizing:border-box;text-shadow:0 1px 2px rgba(0,0,0,.6)}
h1{margin:0;font:500 clamp(64px,19vw,104px)/1 Print,Georgia,serif}
p{margin:10px auto 34px;color:#b9b29b;max-width:28ch;text-wrap:balance}
a.go{display:inline-block;padding:15px 28px;font:500 24px/1 Print,Georgia,serif;color:#f2e8d2;text-decoration:none;
  border:1px solid #d6b26a;background:rgba(214,178,106,.16);box-shadow:inset 0 0 0 4px transparent,inset 0 0 0 5px rgba(214,178,106,.4);border-radius:3px}
a.go:focus-visible{outline:1.5px solid #d6b26a;outline-offset:5px}
code{font-size:.9em;color:#f2e8d2}
</style></head>
<body><main><div>${body}</div></main></body></html>`,
      { status, headers: { 'content-type': 'text/html; charset=utf-8', ...headers } },
    ),
  );
}

/** Everyone gets in unless ALLOWED_LOGINS names who may. Each login has its own deck either way. */
function allowed(env: Env, login: string): boolean {
  const list = (env.ALLOWED_LOGINS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return list.length === 0 || list.includes(login.toLowerCase());
}

const configured = (env: Env) => !!(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET && env.SESSION_SECRET && env.SESSION_SECRET.length >= 32);

async function session(req: Request, env: Env): Promise<SessionData | null> {
  const s = await unseal(readCookie(req, SESSION), env.SESSION_SECRET ?? '');
  return s && allowed(env, s.login) ? s : null;
}

// ------------------------------------------------------------------ login

function login(req: Request, env: Env): Response {
  const url = new URL(req.url);
  const state = randomToken();
  const auth = new URL(`${env.GITHUB_WEB}/login/oauth/authorize`);
  auth.searchParams.set('client_id', env.GITHUB_CLIENT_ID!);
  auth.searchParams.set('redirect_uri', `${url.origin}/auth/callback`);
  auth.searchParams.set('scope', 'repo');
  auth.searchParams.set('state', state);
  auth.searchParams.set('allow_signup', 'false');
  return new Response(null, { status: 302, headers: { location: auth.toString(), 'set-cookie': cookie(STATE, state, 600) } });
}

async function callback(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const code = url.searchParams.get('code') ?? '';
  const state = url.searchParams.get('state') ?? '';
  const expected = readCookie(req, STATE) ?? '';
  const clear = cookie(STATE, '', 0);
  if (!code || !state || !expected || !same(state, expected)) {
    return page('DeckOwl', `<h1>DeckOwl</h1><p>That sign-in link expired. Start again.</p><a class="go" href="/login">Sign in with GitHub</a>`, 400, { 'set-cookie': clear });
  }
  const res = await fetch(`${env.GITHUB_WEB}/login/oauth/access_token`, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'DeckOwl' },
    body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code, redirect_uri: `${url.origin}/auth/callback` }),
  });
  const tok = (await res.json().catch(() => ({}))) as { access_token?: string; error_description?: string };
  if (!tok.access_token) {
    return page('DeckOwl', `<h1>DeckOwl</h1><p>GitHub did not let you in${tok.error_description ? `: ${esc(tok.error_description)}` : ''}.</p><a class="go" href="/login">Try again</a>`, 400, { 'set-cookie': clear });
  }
  const me = await new GitHub(env, tok.access_token).rest<{ login: string }>('GET', '/user');
  if (!allowed(env, me.login)) {
    return page('DeckOwl', `<h1>DeckOwl</h1><p>This DeckOwl is private. You are signed in to GitHub as ${esc(me.login)}.</p>`, 403, { 'set-cookie': clear });
  }
  const value = await seal({ login: me.login, token: tok.access_token, exp: Math.floor(Date.now() / 1000) + MONTH }, env.SESSION_SECRET!);
  const headers = new Headers({ location: '/' });
  headers.append('set-cookie', cookie(SESSION, value, MONTH));
  headers.append('set-cookie', clear);
  return new Response(null, { status: 302, headers });
}

// ------------------------------------------------------------------ api

const keyOf = (repo: string, n: number) => `${repo.toLowerCase()}#${n}`;
const decks = (env: Env, login: string) => env.DECKS.get(env.DECKS.idFromName(`user:${login.toLowerCase()}`));

async function deck(env: Env, s: SessionData): Promise<Response> {
  const prs = await new GitHub(env, s.token).openPrs(s.login);
  const cards = prs.map(toCard);
  const store = decks(env, s.login);
  const { decisions, flags } = await store.snapshot(cards.map((c) => ({ key: keyOf(c.repo, c.number), rev: c.rev })));
  const flagged = new Map(flags.map((f) => [f.key, f.text]));
  for (const c of cards) {
    const f = flagged.get(keyOf(c.repo, c.number));
    if (f) c.note = c.note ? `${f} ${c.note}` : f;
  }
  return json({ login: s.login, prs: cards, decisions });
}

function readDecision(body: unknown): Omit<StoredDecision, 'sent'> | null {
  const b = body as Record<string, unknown>;
  const repo = String(b?.repo ?? '');
  const number = Number(b?.number);
  const action = String(b?.action ?? '');
  const rev = String(b?.rev ?? '');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !Number.isInteger(number) || number <= 0) return null;
  if (!['merge', 'close', 'changes'].includes(action) || !/^[0-9a-f]{7,64}$/i.test(rev)) return null;
  return { key: keyOf(repo, number), repo, number, rev, action: action as StoredDecision['action'], note: String(b?.note ?? '').slice(0, 2000) };
}

/** Why GitHub refused, in his words. */
function refusal(action: string, e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  const status = e instanceof GitHubError ? e.status : 0;
  if (status === 409) return 'It changed after you decided. Look at it again.';
  if (action === 'merge' && status === 405) return `GitHub would not merge it: ${m}`;
  if (status === 403 || status === 404) return `DeckOwl is not allowed to do that in this repository (${m}).`;
  return `GitHub refused: ${m}`;
}

interface Result {
  repo: string;
  number: number;
  action: string;
  ok: boolean;
  message: string;
}

/** Applies every unsent decision on GitHub. The only place anything changes there. */
async function send(env: Env, s: SessionData): Promise<Response> {
  const gh = new GitHub(env, s.token);
  const store = decks(env, s.login);
  const results: Result[] = [];
  for (const d of await store.pending()) {
    const r: Result = { repo: d.repo, number: d.number, action: d.action, ok: false, message: '' };
    try {
      const pr = await gh.pull(d.repo, d.number);
      if (pr.state !== 'open') {
        await store.finish(d.key);
        r.ok = true; // nothing left to do: the card leaves the deck either way
        r.message = pr.merged ? 'It was already merged.' : 'It was already closed.';
      } else if (pr.head.sha !== d.rev) {
        await store.refuse(d.key, pr.head.sha, 'It changed after you decided. Look at it again.');
        r.message = 'It changed after you decided.';
      } else if (d.action === 'merge') {
        if (pr.draft) await gh.markReady(pr.node_id);
        await gh.merge(d.repo, d.number, d.rev, await gh.mergeMethod(d.repo));
        await store.finish(d.key);
        r.ok = true;
      } else if (d.action === 'close') {
        await gh.close(d.repo, d.number);
        await store.finish(d.key);
        r.ok = true;
      } else {
        const note = d.note.trim() || 'Rework this so its intention is clearer.';
        await gh.comment(d.repo, d.number, `**Sent back from DeckOwl**\n\n${note}\n\n<!-- deckowl:changes rev=${d.rev} -->`);
        await gh.label(d.repo, d.number, LABEL).catch(() => {}); // a missing label permission must not undo the send-back
        await store.markSent(d.key);
        r.ok = true;
      }
    } catch (e) {
      const text = refusal(d.action, e);
      await store.refuse(d.key, d.rev, text);
      r.message = text;
    }
    results.push(r);
  }
  return json({ results });
}

async function api(req: Request, env: Env, s: SessionData, path: string): Promise<Response> {
  if (req.method === 'GET' && path === '/api/me') return json({ login: s.login });
  if (req.method === 'GET' && path === '/api/deck') return deck(env, s);
  // everything below changes something: same-origin script requests only
  const origin = req.headers.get('origin');
  if (req.headers.get('x-deckowl') !== '1' || (origin && origin !== new URL(req.url).origin)) return json({ error: 'forbidden' }, 403);
  const store = decks(env, s.login);
  if (req.method === 'PUT' && path === '/api/decision') {
    const d = readDecision(await req.json().catch(() => null));
    if (!d) return json({ error: 'bad decision' }, 400);
    return (await store.put(d)) ? json({ ok: true }) : json({ error: 'already sent' }, 409);
  }
  if (req.method === 'DELETE' && path === '/api/decision') {
    const url = new URL(req.url);
    const key = keyOf(url.searchParams.get('repo') ?? '', Number(url.searchParams.get('number')));
    return (await store.remove(key)) ? json({ ok: true }) : json({ error: 'already sent' }, 409);
  }
  if (req.method === 'POST' && path === '/api/send') return send(env, s);
  if (req.method === 'POST' && path === '/api/logout') return json({ ok: true }, 200, { 'set-cookie': cookie(SESSION, '', 0) });
  return json({ error: 'not found' }, 404);
}

// ------------------------------------------------------------------ entry

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    if (!configured(env)) {
      return page('DeckOwl', `<h1>DeckOwl</h1><p>Almost there. Run <code>npm run deploy</code> once more to connect GitHub.</p>`, 503);
    }
    try {
      if (path.startsWith('/signin/')) return withHeaders(await env.ASSETS.fetch(req), { 'cache-control': 'public, max-age=86400' });
      if (path === '/login') return login(req, env);
      if (path === '/auth/callback') return await callback(req, env);
      const s = await session(req, env);
      if (path.startsWith('/api/')) return s ? await api(req, env, s, path) : json({ error: 'signed out' }, 401);
      if (!s) {
        const accepts = req.headers.get('accept') ?? '';
        if (req.method === 'GET' && (path === '/' || accepts.includes('text/html'))) {
          return page('DeckOwl', `<h1>DeckOwl</h1><p>Your open pull requests, one card at a time.</p><a class="go" href="/login">Sign in with GitHub</a>`);
        }
        return withHeaders(new Response('Signed out', { status: 401 }));
      }
      const asset = await env.ASSETS.fetch(req);
      // hashed build files never change under the same name
      return withHeaders(asset, asset.ok && path.startsWith('/assets/') ? { 'cache-control': 'private, max-age=31536000, immutable' } : {});
    } catch (e) {
      if (e instanceof GitHubError && e.status === 401) {
        // the GitHub token was revoked: sign out so he can sign in again
        if (path.startsWith('/api/')) return json({ error: 'signed out' }, 401, { 'set-cookie': cookie(SESSION, '', 0) });
        return new Response(null, { status: 302, headers: { location: '/', 'set-cookie': cookie(SESSION, '', 0) } });
      }
      console.error(e);
      return path.startsWith('/api/') ? json({ error: 'GitHub could not be reached. Try again.' }, 502) : page('DeckOwl', '<h1>Something broke</h1><p>Reload to try again.</p>', 500);
    }
  },
} satisfies ExportedHandler<Env>;
