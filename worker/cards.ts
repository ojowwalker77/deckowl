// Turns a GitHub pull request into a DeckOwl card. Pure: no Workers APIs, so
// it is unit-tested in node.
//
// The card's intention is written by the Claude session that opened the PR,
// as a hidden block in the PR description:
//
//   <!-- deckowl
//   {"title": "Search remembers your last query", "what": "...", "why": "...",
//    "kind": "Joy", "tier": "uncommon", "note": ""}
//   -->
//
// Everything factual (size, checks, conflicts, revision) comes from GitHub.

export interface GhCheck {
  __typename?: string;
  name?: string;
  context?: string;
  status?: string;
  conclusion?: string | null;
  state?: string;
}

export interface GhPr {
  id?: string;
  number: number;
  title: string;
  body?: string | null;
  url?: string;
  isDraft?: boolean;
  headRefOid: string;
  baseRefName?: string;
  additions?: number;
  deletions?: number;
  changedFiles?: number;
  mergeable?: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN' | string;
  repository: { nameWithOwner: string };
  commits?: { nodes?: { commit?: { statusCheckRollup?: { state?: string; contexts?: { nodes?: GhCheck[] } } | null } }[] };
}

export interface Card {
  repo: string;
  number: number;
  rev: string;
  state: 'open';
  title: string;
  what: string;
  why: string;
  kind: string;
  tier: string;
  additions: number;
  deletions: number;
  files: number;
  checks: 'pass' | 'fail' | 'running';
  checksNote: string;
  conflict: boolean;
  draft: boolean;
  note: string;
  base: string;
  /** true when the PR carries no DeckOwl block, so the card was guessed from the PR itself */
  guessed: boolean;
}

const TIERS = ['common', 'uncommon', 'rare', 'epic', 'legendary'];
const KINDS = ['Speed', 'Security', 'Fix', 'Cleanup', 'Resources', 'Tests', 'Agents', 'Access', 'Control', 'Clarity', 'Docs', 'Polish', 'Gestures', 'Joy', 'Motion'];

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const clip = (s: unknown, n: number) => (typeof s === 'string' ? s : '').replace(/\s+/g, ' ').trim().slice(0, n);

/** The JSON inside the last `<!-- deckowl ... -->` block of a PR description, if it parses. */
export function readBlock(body: string | null | undefined): Record<string, unknown> | null {
  if (!body) return null;
  const all = [...body.matchAll(/<!--\s*deckowl\b([\s\S]*?)-->/gi)];
  const last = all[all.length - 1];
  if (!last) return null;
  try {
    const v = JSON.parse(last[1].trim());
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Check states, worst first. GitHub reports check runs by conclusion and commit statuses by state. */
export function checksOf(pr: GhPr): { checks: Card['checks']; note: string } {
  const rollup = pr.commits?.nodes?.[0]?.commit?.statusCheckRollup;
  if (!rollup) return { checks: 'pass', note: '' }; // no checks configured
  const nodes = rollup.contexts?.nodes ?? [];
  const FAIL = ['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE'];
  const name = (c: GhCheck) => c.name || c.context || 'A check';
  const failing = nodes.filter((c) => FAIL.includes(String(c.conclusion ?? c.state ?? '').toUpperCase()));
  if (failing.length || ['FAILURE', 'ERROR'].includes(String(rollup.state))) {
    const names = failing.map(name).slice(0, 2);
    return { checks: 'fail', note: names.length ? cap(`${names.join(' and ')} failed.`) : 'A check failed.' };
  }
  const running = nodes.some((c) => {
    const v = String(c.__typename === 'CheckRun' ? (c.status === 'COMPLETED' ? c.conclusion ?? '' : '') : c.state ?? '').toUpperCase();
    return v === '' || v === 'PENDING' || v === 'EXPECTED';
  });
  if (running || ['PENDING', 'EXPECTED'].includes(String(rollup.state))) return { checks: 'running', note: '' };
  return { checks: 'pass', note: '' };
}

/** A kind guessed from a conventional-commit title, for PRs that carry no block. */
function guessKind(title: string): string {
  const m = /^(\w+)(\(.+?\))?!?:/.exec(title.trim());
  const t = m?.[1]?.toLowerCase();
  return (
    { fix: 'Fix', perf: 'Speed', docs: 'Docs', test: 'Tests', tests: 'Tests', refactor: 'Cleanup', chore: 'Cleanup', ci: 'Cleanup', build: 'Cleanup', style: 'Polish', feat: 'Joy', security: 'Security' } as Record<string, string>
  )[t ?? ''] ?? 'Change';
}

/** The first paragraph of a PR description as plain text, minus markdown furniture. */
function firstParagraph(body: string | null | undefined): string {
  const text = (body ?? '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/```[\s\S]*?```/g, '')
    .split(/\n\s*\n/)
    .map((p) => p.replace(/^#+\s.*$/gm, '').replace(/[*_`>#]|\[(.*?)\]\(.*?\)/g, '$1').trim())
    .find((p) => p.length > 0 && !/^[-|]/.test(p));
  return clip(text ?? '', 240);
}

export function toCard(pr: GhPr): Card {
  const block = readBlock(pr.body);
  const { checks, note: checksNote } = checksOf(pr);
  const conflict = pr.mergeable === 'CONFLICTING';
  const tier = TIERS.includes(String(block?.tier)) ? String(block!.tier) : 'common';
  const kindRaw = clip(block?.kind, 24);
  const kind = KINDS.find((k) => k.toLowerCase() === kindRaw.toLowerCase()) ?? (kindRaw || guessKind(pr.title));
  const title = clip(block?.title ?? block?.intent, 120) || cap(clip(pr.title.replace(/^\w+(\(.+?\))?!?:\s*/, ''), 120)) || pr.title;
  const notes = [clip(block?.note, 200)];
  if (pr.isDraft) notes.push('It is still a draft; merging marks it ready first.');
  return {
    repo: pr.repository.nameWithOwner,
    number: pr.number,
    rev: pr.headRefOid,
    state: 'open',
    title,
    what: clip(block?.what, 260) || firstParagraph(pr.body),
    why: clip(block?.why, 200) || (block ? '' : 'No DeckOwl card was written for this PR.'),
    kind,
    tier,
    additions: pr.additions ?? 0,
    deletions: pr.deletions ?? 0,
    files: pr.changedFiles ?? 0,
    checks,
    checksNote,
    conflict,
    draft: !!pr.isDraft,
    note: notes.filter(Boolean).join(' '),
    base: pr.baseRefName ?? 'main',
    guessed: !block,
  };
}
