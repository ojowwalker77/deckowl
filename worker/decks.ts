import { DurableObject } from 'cloudflare:workers';

// One Durable Object per GitHub login holds that person's decisions, so
// every save is strongly consistent and ordered. SQLite-backed.

export interface StoredDecision {
  key: string;
  repo: string;
  number: number;
  rev: string;
  action: 'merge' | 'close' | 'changes';
  note: string;
  sent: boolean;
}
export type Flag = {
  key: string;
  rev: string;
  text: string;
};

export class Decks extends DurableObject {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS decisions (
      key TEXT PRIMARY KEY, repo TEXT NOT NULL, number INTEGER NOT NULL, rev TEXT NOT NULL,
      action TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', sent INTEGER NOT NULL DEFAULT 0)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS flags (key TEXT PRIMARY KEY, rev TEXT NOT NULL, text TEXT NOT NULL)`);
  }

  private rows(where = '', ...args: unknown[]): StoredDecision[] {
    return this.sql
      .exec<{ key: string; repo: string; number: number; rev: string; action: string; note: string; sent: number }>(`SELECT * FROM decisions ${where}`, ...args)
      .toArray()
      .map((r) => ({ ...r, action: r.action as StoredDecision['action'], sent: !!r.sent }));
  }

  /** Everything, after dropping what belongs to PRs that are no longer open or have moved on. */
  snapshot(open: { key: string; rev: string }[]): { decisions: StoredDecision[]; flags: Flag[] } {
    const revs = new Map(open.map((o) => [o.key, o.rev]));
    for (const d of this.rows()) if (!revs.has(d.key)) this.sql.exec('DELETE FROM decisions WHERE key = ?', d.key);
    for (const f of this.sql.exec<Flag>('SELECT * FROM flags').toArray()) {
      if (revs.get(f.key) !== f.rev) this.sql.exec('DELETE FROM flags WHERE key = ?', f.key);
    }
    return { decisions: this.rows(), flags: this.sql.exec<Flag>('SELECT * FROM flags').toArray() };
  }

  /** Saves an unsent decision. Refused when a sent one for the same revision exists: sent is final. */
  put(d: Omit<StoredDecision, 'sent'>): boolean {
    const prev = this.rows('WHERE key = ?', d.key)[0];
    if (prev?.sent && prev.rev === d.rev) return false;
    this.sql.exec(
      `INSERT INTO decisions (key, repo, number, rev, action, note, sent) VALUES (?, ?, ?, ?, ?, ?, 0)
       ON CONFLICT(key) DO UPDATE SET repo = excluded.repo, number = excluded.number, rev = excluded.rev,
         action = excluded.action, note = excluded.note, sent = 0`,
      d.key, d.repo, d.number, d.rev, d.action, d.note,
    );
    return true;
  }

  /** Takes back an unsent decision. */
  remove(key: string): boolean {
    const prev = this.rows('WHERE key = ?', key)[0];
    if (prev?.sent) return false;
    this.sql.exec('DELETE FROM decisions WHERE key = ?', key);
    return true;
  }

  pending(): StoredDecision[] {
    return this.rows('WHERE sent = 0');
  }

  /** Done on GitHub and nothing left to show: the PR is merged or closed. */
  finish(key: string) {
    this.sql.exec('DELETE FROM decisions WHERE key = ?', key);
    this.sql.exec('DELETE FROM flags WHERE key = ?', key);
  }

  /** Sent back: stays decided until a new revision arrives. */
  markSent(key: string) {
    this.sql.exec('UPDATE decisions SET sent = 1 WHERE key = ?', key);
    this.sql.exec('DELETE FROM flags WHERE key = ?', key);
  }

  /** GitHub refused it: the card returns to his deck, undecided, with the reason on it. */
  refuse(key: string, rev: string, text: string) {
    this.sql.exec('DELETE FROM decisions WHERE key = ?', key);
    this.sql.exec('INSERT INTO flags (key, rev, text) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET rev = excluded.rev, text = excluded.text', key, rev, text);
  }
}
