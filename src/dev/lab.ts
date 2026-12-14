// Art review sheet: every tier side by side, plus the card back.
// Open with ?lab (or ?lab&scenes for the eight dioramas). Not linked from the app.
import { sampleDeck } from '../core/deck';
import { CardView, pose } from '../gl/card';
import { paintBack } from '../gl/face';
import { PackView } from '../gl/pack';
import { Stage } from '../gl/stage';

export function lab(stage: Stage, q: URLSearchParams) {
  const fit = () => stage.setArea({ x: 0, y: 0, w: innerWidth, h: innerHeight }, innerWidth, innerHeight);
  fit();
  addEventListener('resize', fit);
  CardView.setBack(paintBack(), stage.renderer);
  const deck = sampleDeck();
  if (q.has('packs')) {
    const packs = ['pilot', 'channels'].map((id, i) => {
      const pack = new PackView(stage.renderer, stage.light, id);
      pack.label(id === 'pilot' ? 'Pilot' : 'Channels', 18 - i * 2, true);
      pack.group.visible = true;
      pack.p = pose({ x: (i - 0.5) * 1.3, s: 0.9 });
      pack.tear = Number(q.get('tear') ?? 0) * i;
      pack.glow = pack.tear;
      stage.scene.add(pack.group);
      return pack;
    });
    stage.onFrame((_dt, t) => {
      for (const pack of packs) {
        pack.tiltY = Math.sin(t * 0.8) * 0.2 + 0.15;
        pack.tiltX = -0.05;
        pack.update(t);
      }
    });
    return;
  }
  const pick = q.has('scenes')
    ? [2746, 2751, 2747, 2752, 2750, 2748, 2757, 2745]
    : (q.get('n')?.split(',').map(Number) ?? [2747, 2748, 2746, 2745, 2761, 0]);
  const cols = Number(q.get('cols') ?? Math.ceil(pick.length / (innerWidth < innerHeight ? 3 : 2)));
  const rows = Math.ceil(pick.length / cols);
  const cards = pick.map((n, i) => {
    const card = new CardView(stage.renderer, stage.light);
    const pr = deck.prs.find((p) => p.number === n);
    if (pr) card.setCard(pr, pr.project === 'pilot' ? 'Pilot' : 'Channels');
    else card.setBlank();
    card.group.visible = true;
    const s = Math.min(0.95 / rows, (stage.width / stage.pxPerUnit) / cols / 1.1);
    card.p = pose({ x: ((i % cols) - (cols - 1) / 2) * 1.08 * s, y: -(Math.floor(i / cols) - (rows - 1) / 2) * 1.48 * s, s, ry: pr ? 0 : Math.PI });
    card.u.uFoil.value = 1;
    card.u.uHint.value = pr ? 0 : 1;
    card.setOrder(i * 2);
    stage.scene.add(card.group);
    return card;
  });
  const still = q.has('still');
  stage.onFrame((_dt, t) => {
    for (const card of cards) {
      card.tiltY = still ? Number(q.get('ty') ?? 0.18) : Math.sin(t * 0.8) * 0.25;
      card.tiltX = still ? Number(q.get('tx') ?? -0.06) : Math.cos(t * 0.6) * 0.12;
      card.update(t);
    }
  });
}
