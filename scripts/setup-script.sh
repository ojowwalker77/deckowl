# DeckOwl: every Claude session here writes a card into each PR it opens in his name.
mkdir -p "$HOME/.claude"
sed -i "/^# DeckOwl: every pull request/,/^DECKOWL-END\$/d" "$HOME/.claude/CLAUDE.md" 2>/dev/null || true
cat >> "$HOME/.claude/CLAUDE.md" <<'DECKOWL'
# DeckOwl: every pull request in Jonatas's name carries a card

Jonatas does not read the code of PRs opened in his name. DeckOwl, his live page, pulls every open PR he authored
and shows each one as a card. He judges one thing, whether the intention is right, then merges it, closes it,
or sends it back with a note. To him the card is the PR, so every PR you open in his name must carry one.

## 1. Write the card into the PR description
When you open a PR (gh pr create), end its description with this block, filled in. It is an HTML comment, so
GitHub shows nothing, and DeckOwl reads it. When a push changes what the PR does, update the block (gh pr edit --body).

<!-- deckowl
{"title": "...", "what": "...", "why": "...", "kind": "...", "tier": "...", "note": ""}
-->

- title: THE INTENTION, plain words, at most ~70 chars, from the user's side of the screen.
  "Search remembers your last query", not "Refactor SearchStore to persist state".
- what: one or two sentences on what changes for the person using it, with the size of the effect if measured.
- why: one short line on why it earned its tier.
- kind: one word: Speed, Security, Fix, Cleanup, Resources, Tests, Agents, Access, Control, Clarity, Docs, Polish,
  Gestures, Joy or Motion.
- tier: common, uncommon, rare, epic or legendary (below).
- note: anything to know before deciding (changes a habit, targets a branch other than main...), else "".
The block must be valid JSON. Size, checks, conflicts and the revision come from GitHub; do not write them.
Write like his memo on what "better" means (https://claude.ai/artifact/NyBgGDh8kSL4ubPPqeW1cP): short, plain,
no jargon unless the jargon is the point. Never mention times, dates or how long the work took.

Tiers. Be honest; it is only fun if legendary means it.
- common: housekeeping nobody sees (cleanup, renames, docs, CI).
- uncommon: a small visible improvement, a bug fixed for a few people, a test that protects one flow.
- rare: a clear win on something used daily, a real security or privacy gap closed, a large speed-up.
- epic: a new way to do a core task, or a big resource win across the whole product.
- legendary: changes what people or agents can do at all. About one in twenty, or fewer.

## 2. When he sends a PR back
DeckOwl comments his note on the PR, starting "Sent back from DeckOwl", and adds the label "deckowl: changes".
When you are asked to work on his sent-back PRs, or find that label on a PR you are working on:
1. gh pr list --author @me --label "deckowl: changes" --state open (in each repo you are asked about).
2. Read the newest "Sent back from DeckOwl" comment. Rework the PR so it does what the note asks.
3. Push, update the card block if the intention changed, then remove the label (gh pr edit --remove-label).
The new revision comes back to him as a fresh card.

Merging and closing need nothing from you: DeckOwl does those on GitHub itself when he sends.
DECKOWL-END
DECKOWL
