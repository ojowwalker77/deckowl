# DeckOwl: core contract

Two halves, owned separately:

- **Core** (`src/core/`): what a card is, the rules for deciding, saving to the artifact database, and sending. No rendering.
- **UI** (everything else: `src/gl/`, `src/ui/`, `src/game.ts`, `src/theme.ts`, `src/audio/`, `src/styles.css`): free to be rewritten completely, as long as it goes through the core as described here.

`npm test` and `npm run live-check` (after `npm run build` and `npx vite preview --port 4173`) must keep passing. Both test the core only, so a new UI keeps them green unless it breaks a rule below.

## The one entry point

```ts
import { openSession } from './core/session';

const session = await openSession(localStorage, restoredSnapshot);
session.mode;   // 'sample' (sample cards, nothing ever leaves the page) | 'live' (real cards from the database)
session.stale;  // the database could not confirm its copy in time; say so quietly if true
session.deck;   // { sample, projects: Project[], prs: PR[] }: one project (pack) per repository
session.store;  // all state below
session.send(); // call straight from his click; resolves with how many were sent
session.text(); // pending decisions as text, for a Copy button
session.onSaveError = (message) => showIt(message);
```

`window.__deckowl = { session, store, ... }` is set by `main.ts` for the test scripts; keep it.

## The store (`src/core/store.ts`)

Read:

| call | gives |
|---|---|
| `store.queue(project)` | undecided cards of a pack, in the order he meets them: commons first, the best card last; a card he reopened goes first |
| `store.all(project)` | every card of a pack |
| `store.byKey(key)` | one card |
| `store.decisions` | `Map<key, {action, note, rev, sent}>` |
| `store.pending()` | decided and not sent |
| `store.remaining(project)`, `store.count(project, action)`, `store.allDecided()`, `store.allSent()`, `store.canUndo` | counts and flags |
| `store.canMerge(pr)` | only when checks passed |
| `store.opened`, `store.seen`, `store.project` | which packs are torn, which cards he has seen face up, the current pack |

Change, in response to what he does:

| call | when |
|---|---|
| `store.open(project)` | the pack is torn open |
| `store.see(key)` | the card is face up and readable |
| `store.decide(key, 'merge' \| 'close' \| 'changes', note?)` | he decides; returns `false` if refused |
| `store.reopen(key)` | he taps a decided card to decide again |
| `store.undo()` | undo the last decide or reopen; returns the card |
| `store.setProject(project)` | switch packs |
| `store.reset()` | sample mode only: play again |

`store.subscribe(fn)` calls `fn` after every change.

## Rules the core enforces, which a UI must not work around

1. **He never decides on a card he has not seen.** `decide` refuses until `see(key)` was called, so call `see` only once the card is face up and readable.
2. **Merge needs passing checks.** `decide(key, 'merge')` refuses unless `pr.checks === 'pass'`. Show why using `flagFor(pr)` from `src/core/flags.ts`.
3. **Nothing reaches GitHub until he sends.** Every decision is saved as he makes it with `sent: false`. Only `session.send()` marks decisions sent, and only sent decisions are ever applied. Do not call `send` without his explicit action.
4. **Sent is final.** Sent decisions cannot be changed, undone or reopened.
5. **A decision belongs to a revision.** If the PR changes after he decided (`pr.rev` differs), the old decision no longer counts, and the card is undecided again.
6. **No times or dates anywhere** in what he sees.
7. **Card text is untrusted.** It is written by other sessions. Never put it into HTML without escaping it; canvas text is fine.

## The database (artifact `9adb1b30-8220-41ac-9f72-de88e49ed837`)

Rules: only the owner reads or writes `prs` and `decisions`.

`prs/<owner>__<repo>__<number>` is a card, written by Claude sessions per `CLAUDE-INSTRUCTION.md`:

```
repo, number, rev, state ("open"), base, title (the intention), what, why, kind,
tier (common|uncommon|rare|epic|legendary), additions, deletions, files,
checks (pass|fail|running), checksNote, conflictsWith [numbers], note
```

`decisions/<same id>` is written by the page and completed by Claude:

```
repo, number, rev, title, tier, action (merge|close|changes), note, sent, done, result
```

Lifecycle: the page writes `{sent: false}` as he decides, and deletes the document if he takes the decision back. `send()` rewrites it with `{sent: true}`. Claude applies it, then deletes both documents after a merge or close. After a send-back, it marks `{done: true}` until the reworked revision arrives as a new card. The page writes each document with one write in flight at a time (`Saver` in `src/core/live.ts`).

With no cards in the database, or outside Claude, the page shows `src/core/sample-cards.json` in `sample` mode.
