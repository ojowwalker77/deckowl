# DeckOwl: every Claude session here adds a card for each PR it opens in his name.
mkdir -p "$HOME/.claude"
grep -q "DeckOwl: every pull request" "$HOME/.claude/CLAUDE.md" 2>/dev/null || cat >> "$HOME/.claude/CLAUDE.md" <<'DECKOWL'
# DeckOwl: every pull request in Jonatas's name becomes a card

Jonatas does not read the code of PRs opened in his name. He meets each one as a card in DeckOwl and judges one thing:
is the intention right? Then he merges it, closes it, or sends it back with a note. To him the card is the PR.

DeckOwl is artifact 9adb1b30-8220-41ac-9f72-de88e49ed837 (https://claude.ai/artifact/L86JJx4GmzTjTw4dR73wVQ).
Its database holds the cards. Use the claude-artifacts tools db_get, db_query and db_write with that slug.

## 1. Every PR you open, or push new commits to, gets a card
Right after you open a PR in his name, and again after every push to one, db_write op "set" one document:
- path: prs/<owner>__<repo>__<number>, lower case, any char other than a-z 0-9 _ . - turned into _
  (example: prs/eu-sou-pixel__pilot__2745). If db_get finds it already, pass its version as ifVersion.
- repo: "owner/name". number: the PR number. state: "open". base: the base branch.
- rev: the head commit SHA (gh pr view --json headRefOid). A new rev is a new card he decides on again.
- title: THE INTENTION, plain words, at most ~70 chars, from the user's side of the screen.
  "Search remembers your last query", not "Refactor SearchStore to persist state".
- what: one or two sentences on what changes for the person using it, with the size of the effect if measured.
- why: one short line on why it earned its tier.
- kind: one word: Speed, Security, Fix, Cleanup, Resources, Tests, Agents, Access, Control, Clarity, Docs, Polish,
  Gestures, Joy or Motion.
- tier: common, uncommon, rare, epic or legendary (below).
- additions, deletions, files: from the diff.
- checks: "pass", "fail" or "running". Only "pass" lets him merge. checksNote: when failing, which check and why.
- conflictsWith: numbers of his other open PRs in the same repo that touch the same lines, else [].
- note: anything to know before deciding (changes a habit, targets a branch other than main...), else "".
Write like his memo on what "better" means (https://claude.ai/artifact/NyBgGDh8kSL4ubPPqeW1cP): short, plain,
no jargon unless the jargon is the point. Never mention times, dates or how long the work took.

Tiers. Be honest; it is only fun if legendary means it.
- common: housekeeping nobody sees (cleanup, renames, docs, CI).
- uncommon: a small visible improvement, a bug fixed for a few people, a test that protects one flow.
- rare: a clear win on something used daily, a real security or privacy gap closed, a large speed-up.
- epic: a new way to do a core task, or a big resource win across the whole product.
- legendary: changes what people or agents can do at all. About one in twenty, or fewer.

## 2. A PR of his merged or closed outside DeckOwl
db_write op "merge" on its card with state "merged" or "closed" (pass ifVersion). The card leaves the deck.

## 3. Applying his decisions (when he asks, or a scheduled task does)
1. db_query collection "decisions" where sent == true and done == false.
2. If the PR is no longer open, or its head SHA differs from the decision's rev, do nothing on GitHub:
   set done true, result "changed since he decided".
3. merge: gh pr merge <number> --repo <repo> with the repo's usual method. close: gh pr close.
   changes: post his note as a PR comment, then rework the PR to do what it asks; the new push means a new card (step 1).
4. Write done true and a one-line result on the decision, and state on a merged or closed card. Pass ifVersion each time.
Never act on a decision that is not sent. Nothing reaches GitHub until he sends.

If the claude-artifacts tools are missing in your session, say so in your final message and give the card's fields there.
Never skip a card silently.
DECKOWL
