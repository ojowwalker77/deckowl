import { describe, expect, it } from 'vitest';
import { checksOf, readBlock, toCard, type GhPr } from '../worker/cards';
import { seal, unseal } from '../worker/session';

const base: GhPr = {
  number: 7, title: 'feat: remember the last search', body: '', headRefOid: 'a'.repeat(40), baseRefName: 'main',
  additions: 20, deletions: 3, changedFiles: 2, mergeable: 'MERGEABLE', repository: { nameWithOwner: 'me/app' },
};
const withChecks = (nodes: object[], state = 'SUCCESS'): GhPr => ({ ...base, commits: { nodes: [{ commit: { statusCheckRollup: { state, contexts: { nodes } } } }] } });

describe('cards from pull requests', () => {
  it('reads the intention Claude wrote into the PR description', () => {
    const body = 'Some text\n<!-- deckowl\n{"title":"Search remembers your last query","what":"You land back where you were.","why":"Small and visible.","kind":"joy","tier":"uncommon","note":""}\n-->';
    const c = toCard({ ...base, body });
    expect(c).toMatchObject({ title: 'Search remembers your last query', kind: 'Joy', tier: 'uncommon', guessed: false, repo: 'me/app', rev: base.headRefOid });
  });
  it('uses the last block when there are several, and ignores a broken one', () => {
    expect(readBlock('<!-- deckowl {"tier":"rare"} --> <!-- deckowl {"tier":"epic"} -->')).toEqual({ tier: 'epic' });
    expect(readBlock('<!-- deckowl {not json} -->')).toBeNull();
  });
  it('guesses a card for a PR that has no block, never above common', () => {
    const c = toCard({ ...base, body: '## Summary\n\nSearch now keeps your **last query** between visits.\n\n- detail' });
    expect(c).toMatchObject({ title: 'remember the last search', kind: 'Joy', tier: 'common', guessed: true, what: 'Search now keeps your last query between visits.' });
  });
  it('drafts and conflicts are marked', () => {
    expect(toCard({ ...base, isDraft: true }).note).toContain('draft');
    expect(toCard({ ...base, mergeable: 'CONFLICTING' }).conflict).toBe(true);
  });
  it('turns every shape of check result into pass, running or fail', () => {
    expect(checksOf(base).checks).toBe('pass'); // no checks at all
    expect(checksOf(withChecks([{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }, { __typename: 'CheckRun', name: 'lint', status: 'COMPLETED', conclusion: 'SKIPPED' }])).checks).toBe('pass');
    expect(checksOf(withChecks([{ __typename: 'CheckRun', name: 'test', status: 'IN_PROGRESS', conclusion: null }], 'PENDING')).checks).toBe('running');
    expect(checksOf(withChecks([{ __typename: 'StatusContext', context: 'ci', state: 'PENDING' }], 'PENDING')).checks).toBe('running');
    const f = checksOf(withChecks([{ __typename: 'CheckRun', name: 'e2e', status: 'COMPLETED', conclusion: 'FAILURE' }, { __typename: 'StatusContext', context: 'ci', state: 'PENDING' }], 'FAILURE'));
    expect(f).toEqual({ checks: 'fail', note: 'e2e failed.' });
  });
});

describe('the login cookie', () => {
  const secret = 'x'.repeat(40);
  it('opens only with the same secret, and not after it expires', async () => {
    const v = await seal({ login: 'me', token: 'gho_abc', exp: Date.now() / 1000 + 60 }, secret);
    expect(v).not.toContain('gho_abc');
    expect(await unseal(v, secret)).toMatchObject({ login: 'me', token: 'gho_abc' });
    expect(await unseal(v, 'y'.repeat(40))).toBeNull();
    expect(await unseal(v, secret, Date.now() / 1000 + 120)).toBeNull();
    expect(await unseal(v.slice(0, -2) + 'AA', secret)).toBeNull();
  });
});
