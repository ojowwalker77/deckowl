# DeckOwl: how the pieces fit

```
any Claude session ── opens a PR with a card block in its description ──► GitHub
                                                                            │
worker/ (Cloudflare) ── signs him in with GitHub, reads his open PRs ───────┘
        │   GET /api/deck → cards + his saved decisions
        │   PUT/DELETE /api/decision → saved as he decides, unsent
        │   POST /api/send → merges, closes, or comments + labels, on GitHub
        ▼
the page (dist/, served by the worker after sign-in)
        src/core/  ── the only code that talks to the worker
        everything else ── the UI, free to be rewritten
```

Ownership: `worker/` and `src/core/` are the backend; `src/gl/`, `src/ui/`, `src/game.ts`, `src/theme.ts`, `src/audio/`, `src/styles.css` are the UI.

Checks: `npm test` (core and worker units) and `npm run e2e` (the real worker in workerd, a stand-in GitHub, a browser) must keep passing. Both test behaviour, not pixels, so a new UI keeps them green unless it breaks a rule below.

## The one entry point for the UI

```ts
import { openSession } from './core/session';

const session = await openSession(localStorage, restoredSnapshot); // throws LoadError(message) if GitHub can't be read
session.mode;   // 'live' (behind the worker) | 'sample' (vite dev, or no worker: plays src/core/sample-cards.json)
session.login;  // his GitHub login in live mode
session.deck;   // { sample, projects: Project[], prs: PR[] }: one project (pack) per repository
session.store;  // all state below
session.send(); // on his Send: resolves { done, refused: [{repo, number, action, message}] }
session.text(); // pending decisions as text, for a Copy button
session.onSaveError = (message) => showIt(message);
```

With no open PRs, `deck.projects` is empty: show an empty state. `window.__deckowl = { session, store, ... }` is set by `main.ts` for the tests; keep it.

## The store (`src/core/store.ts`)

Read: `queue(project)` (undecided cards in the order he meets them: commons first, the best last, a reopened card first), `all(project)`, `byKey(key)`, `decisions` (Map key → {action, note, rev, sent}), `pending()`, `remaining(project)`, `count(project, action)`, `allDecided()`, `allSent()`, `canUndo`, `canMerge(pr)`, `opened`, `seen`, `project`.

Change: `open(project)` when a pack is torn, `see(key)` once a card is face up and readable, `decide(key, action, note?)` (returns false if refused), `reopen(key)`, `undo()`, `setProject(project)`, `reset()` (sample only). `subscribe(fn)` fires after every change.

A PR card has: `key` (`owner/repo#n`), `project`, `number`, `rev`, `tier`, `rank` (1–5), `kind`, `title` (the intention), `what`, `why`, `additions`, `deletions`, `files`, `checks` (pass, fail or running), `checksNote`, `conflict`, `draft`, `guessed` (no card block: guessed from the PR, always common), `note`, `base`. `flagFor(pr)` in `src/core/flags.ts` gives the one thing to show before he decides.

## Rules the backend enforces, which a UI must not work around

1. He never decides on a card he has not seen: `decide` refuses until `see(key)`.
2. Merge needs passing checks and no conflict (`canMerge`). The worker merges at the exact commit he saw, and refuses if the PR moved since.
3. Nothing reaches GitHub until he sends. Decisions are saved unsent; only `session.send()` applies them, and only from his action.
4. Sent is final for that revision. A new revision is a new, undecided card.
5. When GitHub refuses (branch protection, a moved head), the card comes back undecided with the reason in its `note`.
6. No times or dates anywhere he looks.
7. Card text is written by other sessions: escape it before it goes into HTML.

## The worker (`worker/`)

- Sign-in: GitHub OAuth (scope `repo`). Anyone can sign in; each login gets its own deck (one Durable Object per login) and acts with its own token. A non-empty `ALLOWED_LOGINS` (wrangler.jsonc) limits who gets a session. The session is a sealed, HttpOnly cookie; the GitHub token never reaches the page.
- Everything, the page's files included, is served only after sign-in.
- Changing requests need the `x-deckowl: 1` header and a same-origin `Origin`.
- Decisions live in a SQLite Durable Object per login (`worker/decks.ts`).
- Secrets: `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `SESSION_SECRET`, all set by `npm run deploy`.
- A card's intention comes from the `<!-- deckowl {...} -->` block in the PR description (`worker/cards.ts`, written per CLAUDE-INSTRUCTION.md). Everything factual comes from GitHub.
