import type { PR } from './types';

export interface Flag {
  text: string;
  /** hard flags block or complicate a merge; soft ones are just worth knowing */
  hard: boolean;
}

/** The one thing he should know before deciding, if there is one. */
export function flagFor(pr: PR): Flag | null {
  if (pr.checks === 'fail') return { text: `${pr.checksNote || 'A check failed.'} It can't merge until that's fixed.`, hard: true };
  if (pr.checks === 'running') return { text: "Checks are still running, so it can't merge yet.", hard: true };
  if (pr.conflict) return { text: `It conflicts with ${pr.base}, so it needs a rebase before it can merge.`, hard: true };
  if (pr.conflictsWith.length)
    return { text: `Edits the same lines as #${pr.conflictsWith.join(' and #')}. Whichever merges second needs a rebase.`, hard: true };
  if (pr.note) return { text: pr.note, hard: false };
  return null;
}

export const checksLabel = (pr: PR): string =>
  pr.checks === 'pass' ? 'checks passed' : pr.checks === 'fail' ? 'checks failed' : 'checks running';

export const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`;
