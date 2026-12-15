export type TierName = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';
export type Checks = 'pass' | 'fail' | 'running';
export type Action = 'merge' | 'close' | 'changes';

/** A repository. Each one is a pack. */
export interface Project {
  /** the repo in lower case, owner/name */
  id: string;
  /** what the pack says: the repo's name */
  name: string;
  /** owner/name on GitHub */
  repo: string;
}

export interface PR {
  /** `${project}#${number}` */
  key: string;
  project: string;
  number: number;
  /** the PR's head commit when its card was written; a new revision is a new card */
  rev: string;
  tier: TierName;
  /** 1 (common) … 5 (legendary) */
  rank: number;
  /** kind of change: Speed, Security, Cleanup … */
  kind: string;
  /** the intention, as a title */
  title: string;
  /** what changes for the person using it */
  what: string;
  /** why it earned its tier */
  why: string;
  additions: number;
  deletions: number;
  files: number;
  checks: Checks;
  /** what failed, when checks === 'fail' */
  checksNote: string;
  /** PR numbers in the same repo that edit the same lines */
  conflictsWith: number[];
  /** GitHub says it conflicts with its base branch, so it can't merge */
  conflict: boolean;
  /** still a draft on GitHub; merging marks it ready first */
  draft: boolean;
  /** the card was guessed from the PR itself: no Claude session wrote its intention */
  guessed: boolean;
  /** something he should know before deciding */
  note: string;
  base: string;
}

export interface Deck {
  sample: boolean;
  projects: Project[];
  prs: PR[];
}

export interface Decision {
  action: Action;
  /** the change he asked for, when action === 'changes' */
  note: string;
  /** the revision he decided on */
  rev: string;
  sent: boolean;
}
