# DeckOwl

Every pull request opened in Jonatas's name, by any Claude session, becomes a card. Each repository is a foil pack he tears open; each PR is a card he turns over, one at a time, and judges on its intention: merge, close, or send it back with a note. Nothing reaches GitHub until he sends his decisions.

**Live:** https://claude.ai/artifact/L86JJx4GmzTjTw4dR73wVQ (the same link every day)

## The art direction: The Lode

The first version's owl, midnight blue and gold filigree are gone. The new world: Claude digs, and he cracks open what it found. Each card is a polished slab of stone with a window cut into another world. The tier is the mineral, and every surface is drawn live by shaders, so it moves under his thumb.

| tier | mineral | reveal |
|---|---|---|
| common | slate | turns straight over |
| uncommon | malachite | turns over, a few sparks, a light sweep |
| rare | tidestone | glows face down until tapped, then a ring of light, rays and a burst |
| epic | amethyst | a longer charge, one full spin, a heavier burst and screen shake, prism foil |
| legendary | sunstone | the room dims, rays gather, two spins, a white flash, a fountain of light, and the card keeps shedding embers while held |

Commons come first and the best card comes last, so every pack builds to its peak.

There are eight dioramas, picked by the kind of change: comet (speed), bastion with a ward (security), lone pine (cleanup), lighthouse (tests and agents), open arch (access and control), mended bridge (fixes), rune stones (docs and polish), lanterns (gestures and joy). Each card's seed varies its sky, its light and its layout. The type is Grenze Gotisch for display, Texturina for titles and Alegreya Sans for reading, bundled so nothing waits on another host. All sound is synthesised in D, so no two sounds clash.

## How it works

```
any Claude session ── opens a PR ──► db: prs/<owner>__<repo>__<number>   (CLAUDE-INSTRUCTION.md)
                                         │
Jonatas ── tears packs, decides ────► db: decisions/<same id>  {action, note, rev, sent:false}
        ── sends ──────────────────► sent:true
                                         │
Claude (when asked, or a scheduled task) ──► applies on GitHub, sets done:true
```

- `src/gl/`: three.js scene and the custom GLSL shaders for the card (stone, window diorama, foil, gem, burn), the foil pack and its tear, the backdrop (reveal light, daybreak) and GPU particles.
- `src/core/`: everything that is not drawing: what a card is, the decision rules, the database and sending. Its API and rules are in [docs/CONTRACT.md](docs/CONTRACT.md); the UI talks only to `openSession()`. Decisions are tied to the PR's revision, so a reworked PR returns as a new card. With no cards in the database yet, the page shows the sample in `src/core/sample-cards.json`.
- `src/ui/hud.ts`: the HTML around the canvas: tabs, action buttons, sheets, the summary binder.
- `CLAUDE-INSTRUCTION.md`: what every Claude session does: writes a card for each PR it opens, applies sent decisions, and keeps the deck true. `scripts/setup-script.sh` installs it into a cloud environment's sessions (it is generated from the instruction; keep them in step).

Gestures: swipe across the pack's top to tear it; tap a glowing card to turn it; swipe right to merge, left to close, up to send back. On a keyboard: Enter to open or turn, ← → ↑ to decide, Z to undo, 1–9 to switch packs.

## Develop

```
npm install
npm run dev          # http://localhost:5173 (sample cards); /lab.html is the art sheet
npm test             # the core: decision rules, data, saving
npm run build        # dist/: index.html, app.js, app.css, cards.json
npm run shots        # drives the built page like a thumb, saves screenshots to shots/
npm run live-check   # the database contract, against a stand-in database (needs the preview on :4173)
```

Publish `dist/` as the artifact's files (index.html, app.js, app.css, cards.json) to keep the same link.
