# DeckOwl: every Claude session here adds a card for each PR it opens in his name.
mkdir -p "$HOME/.claude"
grep -q "DeckOwl: every pull request" "$HOME/.claude/CLAUDE.md" 2>/dev/null || cat >> "$HOME/.claude/CLAUDE.md" <<'DECKOWL'
# DeckOwl: every pull request in Jonatas's name becomes a card

Jonatas does not read the code of PRs opened in his name. He meets each one as a card in DeckOwl and judges one thing:
is the intention right? Then he merges it, closes it, or sends it back with a note. To him the card is the PR.

DeckOwl is artifact 9adb1b30-8220-41ac-9f72-de88e49ed837 (https://claude.ai/artifact/L86JJx4GmzTjTw4dR73wVQ).
Its database holds the cards. Use the claude-artifacts tools db_get, db_query and db_write with that slug.
Every db_write to a document that exists needs its current version as ifVersion (db_get or db_query gives it).

## 1. Every PR you open, or push new commits to, gets a card
Right after you open a PR in his name, and again after every push to one, db_write op "set" prs/<id>, where
<id> is owner__repo__number in lower case, any char other than a-z 0-9 _ . - turned into _ (eu-sou-pixel__pilot__2745).
Get the facts with:
  gh pr view <number> --repo <owner/repo> --json number,headRefOid,additions,deletions,changedFiles,baseRefName,statusCheckRollup
Fields:
- repo "owner/repo"; number; state "open"; base = baseRefName; rev = headRefOid (a new rev is a new card).
- additions, deletions; files = changedFiles.
- checks: "fail" if any check's conclusion or state is FAILURE, ERROR, CANCELLED, TIMED_OUT, ACTION_REQUIRED or
  STARTUP_FAILURE; else "running" if any is empty, PENDING or EXPECTED; else "pass". Only "pass" lets him merge.
  checksNote: when failing, which check and why, in one sentence.
- title: THE INTENTION, plain words, at most ~70 chars, from the user's side of the screen.
  "Search remembers your last query", not "Refactor SearchStore to persist state".
- what: one or two sentences on what changes for the person using it, with the size of the effect if measured.
- why: one short line on why it earned its tier.
- kind: one word: Speed, Security, Fix, Cleanup, Resources, Tests, Agents, Access, Control, Clarity, Docs, Polish,
  Gestures, Joy or Motion.
- tier: common, uncommon, rare, epic or legendary (below).
- conflictsWith: numbers of his other open PRs in the same repo that touch the same lines, else [].
- note: anything to know before deciding (changes a habit, targets a branch other than main...), else "".
Write like his memo on what "better" means (https://claude.ai/artifact/NyBgGDh8kSL4ubPPqeW1cP): short, plain,
no jargon unless the jargon is the point. Never mention times, dates or how long the work took.
If decisions/<id> exists with an older rev, delete it: he decides on the new revision afresh.

Tiers. Be honest; it is only fun if legendary means it.
- common: housekeeping nobody sees (cleanup, renames, docs, CI).
- uncommon: a small visible improvement, a bug fixed for a few people, a test that protects one flow.
- rare: a clear win on something used daily, a real security or privacy gap closed, a large speed-up.
- epic: a new way to do a core task, or a big resource win across the whole product.
- legendary: changes what people or agents can do at all. About one in twenty, or fewer.

## 2. A PR of his merged or closed outside DeckOwl
Delete prs/<id> and decisions/<id>. The database only holds open PRs.

## 3. Applying his decisions: when he asks ("apply my DeckOwl decisions"), or a scheduled task does
1. db_query collection "decisions" where sent == true and done == false.
2. For each, gh pr view it. If it is no longer open, do section 2. If headRefOid differs from the decision's rev,
   do nothing on GitHub: delete decisions/<id> and rewrite the card (section 1), so he decides on what is there now.
3. merge: gh pr merge <number> --repo <repo> with the repo's usual method (--squash, --merge or --rebase).
   close: gh pr close <number> --repo <repo>.
   changes: gh pr comment with his note, then rework the PR to do what it asks; the push means a new card (section 1).
4. After a merge or close: delete prs/<id> and decisions/<id>. After changes: merge {done: true, result: "<one line>"}.
   If GitHub refuses (conflict, branch protection): delete decisions/<id> and set the card's note to why, in plain
   words ("It can't merge: main changed under it"). The card returns to his deck with the reason on it.
Never act on a decision that is not sent. Nothing reaches GitHub until he sends.

## 4. Keeping the deck true (part of every run of section 3)
- For every card in prs: if its PR is no longer open, do section 2. If headRefOid moved, rewrite the card (section 1).
- If gh can list his PRs (gh search prs --author <his login> --state open), add a card for any open PR missing one.

If the claude-artifacts tools are missing in your session, say so in your final message and give the card's fields there.
Never skip a card silently.
DECKOWL
