import type { Checks, Deck, PR, Project, TierName } from './types';
import sampleJson from './sample-cards.json';

export const TIERS: TierName[] = ['common', 'uncommon', 'rare', 'epic', 'legendary'];

const str = (v: unknown, max = 400): string => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max).trim();
const int = (v: unknown): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** The database id of a PR's card, and of the decision on it. */
export const docId = (repo: string, number: number): string => `${repo.toLowerCase().replace('/', '__').replace(/[^a-z0-9_.-]/g, '_')}__${number}`;

/**
 * Turns PR cards from anywhere (the sample file, the database) into a Deck the
 * page can trust. Unknown tiers become common; unknown check states become
 * "running", so a card can never be merged on a value nobody understood. Cards
 * without a repo, a number or a title are dropped, and so are PRs that are no
 * longer open.
 */
export function normalizeDeck(raw: unknown): Deck | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const projects: Project[] = [];
  const prs: PR[] = [];
  for (const x of Array.isArray(r.prs) ? r.prs : []) {
    const repo = str(x?.repo, 140);
    const number = int(x?.number);
    const title = str(x?.title, 160);
    if (!REPO.test(repo) || !number || !title) continue;
    if (x?.state && x.state !== 'open') continue;
    const project = repo.toLowerCase();
    const key = `${project}#${number}`;
    if (prs.some((p) => p.key === key)) continue;
    if (!projects.some((p) => p.id === project)) {
      const short = repo.split('/')[1];
      projects.push({ id: project, name: str(x?.repoName, 40) || short.charAt(0).toUpperCase() + short.slice(1), repo });
    }
    const tier = (TIERS as string[]).includes(x?.tier) ? (x.tier as TierName) : 'common';
    const checks: Checks = x?.checks === 'pass' || x?.checks === 'fail' ? x.checks : 'running';
    prs.push({
      key, project, number, rev: str(x?.rev, 64), tier, rank: TIERS.indexOf(tier) + 1,
      kind: str(x?.kind, 24) || 'Change',
      title,
      what: str(x?.what, 260),
      why: str(x?.why, 200),
      additions: int(x?.additions), deletions: int(x?.deletions), files: int(x?.files),
      checks,
      checksNote: str(x?.checksNote, 160),
      conflictsWith: (Array.isArray(x?.conflictsWith) ? x.conflictsWith : []).map(int).filter(Boolean).slice(0, 6),
      note: str(x?.note, 200),
      conflict: x?.conflict === true,
      draft: x?.draft === true,
      guessed: x?.guessed === true,
      base: str(x?.base, 60) || 'main',
    });
  }
  // packs with the best card first, so the most exciting pack is the first tab
  const best = (id: string) => Math.max(...prs.filter((p) => p.project === id).map((p) => p.rank));
  projects.sort((a, b) => best(b.id) - best(a.id) || a.name.localeCompare(b.name));
  return { sample: r.sample === true, projects, prs };
}

export const sampleDeck = (): Deck => normalizeDeck(sampleJson)!;

export const prUrl = (deck: Deck, pr: PR): string => {
  const repo = deck.projects.find((p) => p.id === pr.project)?.repo;
  return repo ? `https://github.com/${repo}/pull/${pr.number}` : '';
};
