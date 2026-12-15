import type { Action, Decision, Deck, PR } from './types';

export interface Storage {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

interface Saved {
  decisions: Record<string, Decision>;
  opened: string[];
  seen: string[];
  project?: string;
}

interface UndoStep {
  key: string;
  prev: Decision | undefined;
}

const KEY = 'deckowl-v1';

/**
 * Everything he has decided this morning, and nothing else. No rendering.
 * Decisions stay here until send() marks them; only then does anything
 * leave the page.
 */
export class Store {
  readonly decisions = new Map<string, Decision>();
  /** projects whose pack is torn open */
  readonly opened = new Set<string>();
  /** cards he has seen face up */
  readonly seen = new Set<string>();
  project: string;
  private undoStack: UndoStep[] = [];
  /** a card pulled back out of the pile to decide again; it goes to the front */
  private pick: string | null = null;
  private listeners = new Set<() => void>();

  /** told about every decision that changes, so it can be saved where Claude can read it */
  onDecision: ((pr: PR, decision: Decision | null) => void) | null = null;

  constructor(readonly deck: Deck, private storage?: Storage) {
    this.project = deck.projects[0]?.id ?? '';
    this.load();
    if (!deck.projects.some((p) => p.id === this.project)) this.project = deck.projects[0]?.id ?? '';
  }

  // ---- reading ----
  byKey(key: string): PR | undefined {
    return this.deck.prs.find((p) => p.key === key);
  }
  all(project: string): PR[] {
    return this.deck.prs.filter((p) => p.project === project);
  }
  /** Undecided cards in the order he meets them: commons first, the best last. */
  queue(project: string): PR[] {
    const q = this.all(project)
      .filter((p) => !this.decisions.has(p.key))
      .sort((a, b) => a.rank - b.rank || a.number - b.number);
    if (this.pick) {
      const i = q.findIndex((p) => p.key === this.pick);
      if (i > 0) q.unshift(q.splice(i, 1)[0]);
    }
    return q;
  }
  remaining(project: string): number {
    return this.queue(project).length;
  }
  canMerge(pr: PR): boolean {
    return pr.checks === 'pass' && !pr.conflict;
  }
  /** Decisions made and not yet sent. */
  pending(): { pr: PR; decision: Decision }[] {
    return this.deck.prs.flatMap((pr) => {
      const decision = this.decisions.get(pr.key);
      return decision && !decision.sent ? [{ pr, decision }] : [];
    });
  }
  count(project: string, action: Action): number {
    return this.all(project).filter((p) => this.decisions.get(p.key)?.action === action).length;
  }
  allDecided(): boolean {
    return this.deck.prs.every((p) => this.decisions.has(p.key));
  }
  allSent(): boolean {
    return this.deck.prs.length > 0 && this.deck.prs.every((p) => this.decisions.get(p.key)?.sent);
  }
  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  // ---- changing ----
  open(project: string) {
    this.opened.add(project);
    this.changed();
  }
  see(key: string) {
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.changed();
  }
  setProject(project: string) {
    if (!this.deck.projects.some((p) => p.id === project) || project === this.project) return;
    this.project = project;
    this.pick = null;
    this.changed();
  }
  /** Returns false when the decision is refused: unseen, already sent, or a merge the checks forbid. */
  decide(key: string, action: Action, note = ''): boolean {
    const pr = this.byKey(key);
    if (!pr || !this.seen.has(key)) return false;
    const prev = this.decisions.get(key);
    if (prev?.sent) return false;
    if (action === 'merge' && !this.canMerge(pr)) return false;
    this.undoStack.push({ key, prev });
    const d: Decision = { action, note: action === 'changes' ? note.trim() : '', rev: pr.rev, sent: false };
    this.decisions.set(key, d);
    if (this.pick === key) this.pick = null;
    this.onDecision?.(pr, d);
    this.changed();
    return true;
  }
  /** Puts a decided card back on top of its pack to decide again. */
  reopen(key: string): boolean {
    const pr = this.byKey(key);
    const prev = this.decisions.get(key);
    if (!pr || !prev || prev.sent) return false;
    this.undoStack.push({ key, prev });
    this.decisions.delete(key);
    this.pick = key;
    this.project = pr.project;
    this.onDecision?.(pr, null);
    this.changed();
    return true;
  }
  /** Reverses the last decide() or reopen(). Returns the card it touched. */
  undo(): PR | undefined {
    const step = this.undoStack.pop();
    if (!step) return undefined;
    const pr = this.byKey(step.key);
    if (!pr) return undefined;
    if (step.prev) {
      this.decisions.set(step.key, step.prev);
      if (this.pick === step.key) this.pick = null;
    } else {
      this.decisions.delete(step.key);
      this.pick = step.key;
      this.project = pr.project;
      this.opened.add(pr.project);
    }
    this.onDecision?.(pr, this.decisions.get(step.key) ?? null);
    this.changed();
    return pr;
  }
  /** Marks every pending decision as sent. Sent decisions can no longer change. */
  markSent() {
    for (const { decision } of this.pending()) decision.sent = true;
    this.undoStack = [];
    this.pick = null;
    this.changed();
  }
  /** Drops a decision without undo: GitHub refused it, so the card goes back in his hand. */
  forget(key: string) {
    if (!this.decisions.delete(key)) return;
    const pr = this.byKey(key);
    if (pr) this.pick = this.pick ?? key;
    this.changed();
  }

  /** Forget this deck's progress (sample cards only: lets him play them again). */
  reset() {
    this.decisions.clear();
    this.opened.clear();
    this.seen.clear();
    this.undoStack = [];
    this.pick = null;
    this.project = this.deck.projects[0]?.id ?? '';
    this.changed();
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  // ---- saving ----
  snapshot(): Saved {
    return {
      decisions: Object.fromEntries(this.decisions),
      opened: [...this.opened],
      seen: [...this.seen],
      project: this.project,
    };
  }
  restore(saved: Partial<Saved> | null | undefined) {
    if (!saved) return;
    for (const [key, d] of Object.entries(saved.decisions ?? {})) {
      const pr = this.byKey(key);
      if (!pr || !d || !['merge', 'close', 'changes'].includes(d.action)) continue;
      // a decision on an older revision of the PR no longer counts: it is a new card now
      if (String(d.rev ?? '') !== pr.rev) continue;
      if (d.action === 'merge' && !this.canMerge(pr) && !d.sent) continue;
      this.decisions.set(key, { action: d.action, note: String(d.note ?? ''), rev: pr.rev, sent: !!d.sent });
      this.seen.add(key);
    }
    for (const p of saved.opened ?? []) if (this.deck.projects.some((x) => x.id === p)) this.opened.add(p);
    for (const k of saved.seen ?? []) if (this.byKey(k)) this.seen.add(k);
    if (saved.project) this.project = saved.project;
  }
  private load() {
    try {
      const raw = this.storage?.getItem(KEY);
      if (raw) this.restore(JSON.parse(raw));
    } catch {
      /* a broken save is the same as none */
    }
  }
  private changed() {
    try {
      this.storage?.setItem(KEY, JSON.stringify(this.snapshot()));
    } catch {
      /* storage can be missing or full; the session still works */
    }
    for (const fn of this.listeners) fn();
  }
}

const VERB: Record<Action, string> = { merge: 'Merge', close: 'Close', changes: 'Request changes' };

/** The message his decisions become. This text is the only thing that leaves the page. */
export function decisionsText(deck: Deck, pending: { pr: PR; decision: Decision }[]): string {
  const repo = (pr: PR) => deck.projects.find((p) => p.id === pr.project)?.repo || pr.project;
  const lines = pending.map(
    ({ pr, decision }) =>
      `- ${VERB[decision.action]}: ${repo(pr)} #${pr.number}, ${pr.title}${decision.note ? `. Change wanted: ${decision.note}` : ''}`,
  );
  return `DeckOwl decisions${deck.sample ? ' (SAMPLE DATA, do not act on these)' : ''}:\n${lines.join('\n')}`;
}

export function decisionsPayload(deck: Deck, pending: { pr: PR; decision: Decision }[]) {
  return {
    kind: 'deckowl-decisions',
    decisions: pending.map(({ pr, decision }) => ({
      repo: deck.projects.find((p) => p.id === pr.project)?.repo || pr.project,
      number: pr.number,
      title: pr.title,
      tier: pr.tier,
      action: decision.action,
      note: decision.note,
    })),
    text: decisionsText(deck, pending),
  };
}
