// A stand-in for GitHub, for the end-to-end test: OAuth, /user, the GraphQL
// search, and the REST calls DeckOwl makes when he sends. Every call is
// recorded; GET /__calls returns them, POST /__state changes the scenario.
import http from 'node:http';

const port = Number(process.argv[2] ?? 8790);
const sha = (c) => c.repeat(40);
const block = (o) => `Summary of the change.\n\n<!-- deckowl\n${JSON.stringify(o)}\n-->`;

const fresh = () => ({
  login: 'ojowwalker77',
  calls: [],
  prs: {
    'me/app#7': { repo: 'me/app', number: 7, title: 'feat: remember search', isDraft: true, head: sha('a'), mergeable: 'MERGEABLE', checks: 'SUCCESS',
      body: block({ title: 'Search remembers your last query', what: 'You land back where you were.', why: 'Small and visible.', kind: 'Joy', tier: 'rare' }) },
    'me/app#8': { repo: 'me/app', number: 8, title: 'chore: drop old flag', isDraft: false, head: sha('b'), mergeable: 'MERGEABLE', checks: 'FAILURE', body: 'Removes the flag nobody reads.' },
    'me/app#9': { repo: 'me/app', number: 9, title: 'fix: tz', isDraft: false, head: sha('c'), mergeable: 'CONFLICTING', checks: 'SUCCESS', body: block({ title: 'Due dates in the client time zone', tier: 'uncommon', kind: 'Fix' }) },
    'me/site#2': { repo: 'me/site', number: 2, title: 'perf: fonts', isDraft: false, head: sha('d'), mergeable: 'MERGEABLE', checks: 'SUCCESS', body: block({ title: 'Pages show text before the fonts arrive', tier: 'epic', kind: 'Speed' }) },
    'me/site#3': { repo: 'me/site', number: 3, title: 'feat: dark mode', isDraft: false, head: sha('e'), mergeable: 'MERGEABLE', checks: 'SUCCESS', body: block({ title: 'A dark mode that follows the phone', tier: 'legendary', kind: 'Joy' }), refuseMerge: true },
  },
});
let state = fresh();

const send = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(body === undefined ? '' : JSON.stringify(body));
};

const gqlNode = (p) => ({
  id: `PR_${p.repo}_${p.number}`, number: p.number, title: p.title, body: p.body, url: `https://github.com/${p.repo}/pull/${p.number}`,
  isDraft: p.isDraft, headRefOid: p.head, baseRefName: 'main', additions: 12, deletions: 3, changedFiles: 2, mergeable: p.mergeable,
  repository: { nameWithOwner: p.repo },
  commits: { nodes: [{ commit: { statusCheckRollup: { state: p.checks, contexts: { nodes: [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: p.checks }] } } } }] },
});

http
  .createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = new URL(req.url, `http://${req.headers.host}`);
      const body = raw ? JSON.parse(raw) : null;
      const auth = req.headers.authorization ?? '';
      const p = url.pathname;
      if (p === '/__calls') return send(res, 200, state.calls);
      if (p === '/__state') {
        if (body?.reset) state = fresh();
        if (body?.login) state.login = body.login;
        if (body?.moveHead) state.prs[body.moveHead].head = sha('f');
        return send(res, 200, { ok: true });
      }
      state.calls.push(`${req.method} ${p}${body?.merge_method ? ` ${body.merge_method}` : ''}${body?.state ? ` ${body.state}` : ''}${body?.query?.includes('markPullRequestReadyForReview') ? ' ready' : ''}`);
      // ---- OAuth: the browser is sent straight back, as if he clicked Authorize
      if (p === '/login/oauth/authorize') {
        const back = new URL(url.searchParams.get('redirect_uri'));
        back.searchParams.set('code', 'code-123');
        back.searchParams.set('state', url.searchParams.get('state'));
        res.writeHead(302, { location: back.toString() });
        return res.end();
      }
      if (p === '/login/oauth/access_token') return send(res, 200, body?.code === 'code-123' && body?.client_secret === 'test-secret' ? { access_token: 'gho_test' } : { error_description: 'bad code' });
      if (auth !== 'Bearer gho_test') return send(res, 401, { message: 'Bad credentials' });
      if (p === '/user') return send(res, 200, { login: state.login });
      if (p === '/graphql') {
        if (body.query.includes('markPullRequestReadyForReview')) {
          const pr = Object.values(state.prs).find((x) => `PR_${x.repo}_${x.number}` === body.variables.id);
          if (pr) pr.isDraft = false;
          return send(res, 200, { data: { markPullRequestReadyForReview: { pullRequest: { isDraft: false } } } });
        }
        const open = Object.values(state.prs).filter((x) => !x.closed && !x.merged);
        return send(res, 200, { data: { search: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: open.map(gqlNode) } } });
      }
      const m = /^\/repos\/([\w.-]+\/[\w.-]+)(?:\/(pulls|issues)\/(\d+)(?:\/(merge|comments|labels))?)?$/.exec(p);
      if (!m) return send(res, 404, { message: 'Not Found' });
      const [, repo, kind, n, sub] = m;
      if (!kind) return send(res, 200, { allow_squash_merge: true, allow_merge_commit: true, allow_rebase_merge: false });
      const pr = state.prs[`${repo}#${n}`];
      if (!pr) return send(res, 404, { message: 'Not Found' });
      if (kind === 'pulls' && !sub && req.method === 'GET')
        return send(res, 200, { state: pr.closed || pr.merged ? 'closed' : 'open', merged: !!pr.merged, draft: pr.isDraft, node_id: `PR_${repo}_${n}`, head: { sha: pr.head } });
      if (sub === 'merge') {
        if (pr.isDraft) return send(res, 405, { message: 'Pull Request is still a draft' });
        if (pr.refuseMerge) return send(res, 405, { message: 'Required status check "deploy" is expected.' });
        if (body.sha !== pr.head) return send(res, 409, { message: 'Head branch was modified.' });
        pr.merged = true;
        return send(res, 200, { merged: true });
      }
      if (kind === 'pulls' && req.method === 'PATCH') {
        pr.closed = body.state === 'closed';
        return send(res, 200, {});
      }
      if (sub === 'comments') {
        pr.comments = [...(pr.comments ?? []), body.body];
        return send(res, 201, {});
      }
      if (sub === 'labels') {
        pr.labels = body.labels;
        return send(res, 200, []);
      }
      return send(res, 404, { message: 'Not Found' });
    });
  })
  .listen(port, '127.0.0.1', () => console.log(`fake GitHub on ${port}`));
