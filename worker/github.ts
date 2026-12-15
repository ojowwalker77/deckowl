import type { GhPr } from './cards';

// Every call the worker makes to GitHub. `api` and `web` are configurable so
// the end-to-end test can point them at a stand-in GitHub.

export interface GitHubEnv {
  GITHUB_API: string;
  GITHUB_WEB: string;
}

export class GitHubError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export class GitHub {
  constructor(private env: GitHubEnv, private token: string) {}

  async rest<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.env.GITHUB_API}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'DeckOwl',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    if (!res.ok) throw new GitHubError(res.status, String(json?.message ?? res.statusText));
    return json as T;
  }

  async graphql<T = unknown>(query: string, variables: Record<string, unknown>): Promise<T> {
    const json = await this.rest<{ data?: T; errors?: { message: string }[] }>('POST', '/graphql', { query, variables });
    if (json.errors?.length && !json.data) throw new GitHubError(502, json.errors[0].message);
    return json.data as T;
  }

  /** Every open PR the user authored, newest activity first, drafts included. */
  async openPrs(login: string): Promise<GhPr[]> {
    const query = `query($q: String!, $after: String) {
      search(query: $q, type: ISSUE, first: 50, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { ... on PullRequest {
          id number title body url isDraft headRefOid baseRefName additions deletions changedFiles mergeable
          repository { nameWithOwner }
          commits(last: 1) { nodes { commit { statusCheckRollup { state contexts(first: 50) { nodes {
            __typename ... on CheckRun { name status conclusion } ... on StatusContext { context state }
          } } } } } }
        } }
      }
    }`;
    const out: GhPr[] = [];
    let after: string | null = null;
    for (let page = 0; page < 4; page++) {
      const data: { search: { pageInfo: { hasNextPage: boolean; endCursor: string }; nodes: GhPr[] } } = await this.graphql(query, {
        q: `is:pr is:open author:${login} archived:false sort:updated-desc`,
        after,
      });
      out.push(...data.search.nodes.filter((n) => n && typeof n.number === 'number'));
      if (!data.search.pageInfo.hasNextPage) break;
      after = data.search.pageInfo.endCursor;
    }
    return out;
  }

  pull(repo: string, n: number) {
    return this.rest<{ state: string; merged: boolean; draft: boolean; node_id: string; head: { sha: string } }>('GET', `/repos/${repo}/pulls/${n}`);
  }

  async mergeMethod(repo: string): Promise<'squash' | 'merge' | 'rebase'> {
    const r = await this.rest<{ allow_squash_merge?: boolean; allow_merge_commit?: boolean; allow_rebase_merge?: boolean }>('GET', `/repos/${repo}`);
    if (r.allow_squash_merge !== false) return 'squash';
    if (r.allow_merge_commit !== false) return 'merge';
    return 'rebase';
  }

  markReady(nodeId: string) {
    return this.graphql('mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { isDraft } } }', { id: nodeId });
  }

  merge(repo: string, n: number, sha: string, method: string) {
    return this.rest('PUT', `/repos/${repo}/pulls/${n}/merge`, { sha, merge_method: method });
  }

  close(repo: string, n: number) {
    return this.rest('PATCH', `/repos/${repo}/pulls/${n}`, { state: 'closed' });
  }

  comment(repo: string, n: number, body: string) {
    return this.rest('POST', `/repos/${repo}/issues/${n}/comments`, { body });
  }

  label(repo: string, n: number, name: string) {
    return this.rest('POST', `/repos/${repo}/issues/${n}/labels`, { labels: [name] });
  }
}
