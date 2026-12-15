# DeckOwl

Every pull request open in Jonatas's name becomes a card. Each repository is a foil pack he tears open; each PR is a card he turns over, one at a time, and judges on its intention: merge, close, or send it back with a note. Nothing reaches GitHub until he presses Send, and then DeckOwl does it.

It is a live page on Cloudflare: sign in with GitHub and it pulls your open PRs.

## Put it live (once, from your computer)

```
git clone https://github.com/ojowwalker77/deckowl && cd deckowl
npm install
npm run deploy                                    # https://deckowl.<your-account>.workers.dev
npm run deploy -- --domain deckowl.example.com    # or your own subdomain, if the zone is on Cloudflare
```

The first run signs you in to Cloudflare in the browser, then asks you to register a GitHub sign-in app (one form; it prints the exact values) and paste its Client ID and secret. Later runs just build and upload. Anyone with a GitHub account can sign in and gets their own deck of their own PRs, acting with their own GitHub sign-in. To keep it private, list logins in `ALLOWED_LOGINS` in `wrangler.jsonc`.

## How cards get their intention

Every Claude session follows [CLAUDE-INSTRUCTION.md](CLAUDE-INSTRUCTION.md): when it opens a PR in his name, it ends the description with a hidden block, which DeckOwl reads:

```
<!-- deckowl
{"title": "Search remembers your last query", "what": "You land back where you were.",
 "why": "Small and visible.", "kind": "Joy", "tier": "uncommon", "note": ""}
-->
```

Everything factual (size, checks, conflicts, draft, revision) comes from GitHub. A PR without the block still shows up, as a common card guessed from its title and description.

When he sends: **merge** marks a draft ready, then merges at the exact commit he saw, with the repo's merge method. **Close** closes the PR. **Send back** comments his note and adds the label `deckowl: changes` for the next Claude session to pick up. If GitHub refuses, or the PR moved after he decided, the card comes back to him with the reason on it.

## Layout

- `worker/`: the Cloudflare Worker: GitHub sign-in, reading PRs, saving decisions, applying them. Decisions live in a SQLite Durable Object per login.
- `src/core/`: the page's data and decision rules; the only code that talks to the worker.
- `src/gl/`, `src/ui/`, `src/game.ts`, `src/theme.ts`, `src/audio/`, `src/styles.css`: the UI (three.js, custom shaders). Free to be rewritten through the API in [docs/CONTRACT.md](docs/CONTRACT.md).

## Develop

```
npm run dev          # the page alone, with sample cards: http://localhost:5173 (/lab.html is the art sheet)
npm run dev:worker   # the real worker on :8787 (needs a .dev.vars with the three secrets)
npm test             # core and worker units
npm run e2e          # the real worker in workerd, a stand-in GitHub, a browser: sign-in through Send
npm run shots        # phone and desktop screenshots of the sample flow (needs `npx vite preview --port 4173`)
```
