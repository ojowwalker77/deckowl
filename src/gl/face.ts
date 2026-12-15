import { checksLabel, flagFor, plural } from '../core/flags';
import { FONT, TIER } from '../theme';
import type { PR } from '../core/types';

// Card faces are painted on a 2D canvas (type, panels) and handed to the card
// shader with a mask that says where the window, the metal inlay and the gem
// are. Stone, light, foil and the world in the window are all shader work.

export const FACE_W = 1000;
export const FACE_H = 1400;
export const WIN = { x0: 74, x1: 926, y0: 96, y1: 712 };
export const GEM = { x: 500, y: 96, r: 52 };
const MASK_SCALE = 0.5;

const BONE = '#f4ead9';
const INK = '#2a1e15';

export function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function windowPath(ctx: CanvasRenderingContext2D, grow = 0) {
  const { x0, x1, y0, y1 } = WIN;
  const l = x0 - grow, r = x1 + grow, t = y0 - grow, b = y1 + grow;
  const sh = 170 + grow, br = 20 + grow;
  ctx.beginPath();
  ctx.moveTo(l, b - br);
  ctx.lineTo(l, t + sh);
  ctx.quadraticCurveTo(l, t, l + sh, t);
  ctx.lineTo(r - sh, t);
  ctx.quadraticCurveTo(r, t, r, t + sh);
  ctx.lineTo(r, b - br);
  ctx.quadraticCurveTo(r, b, r - br, b);
  ctx.lineTo(l + br, b);
  ctx.quadraticCurveTo(l, b, l, b - br);
  ctx.closePath();
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > max) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

const spaced = (ctx: CanvasRenderingContext2D, px: number) => {
  (ctx as unknown as { letterSpacing: string }).letterSpacing = `${px}px`;
};

/** Paints the front of a card. `face` is colour over transparency, `mask` is R inlay, G window, B gem. */
export function paintFace(face: HTMLCanvasElement, mask: HTMLCanvasElement, pr: PR, projectName: string) {
  const tier = TIER[pr.rank];
  const f = face.getContext('2d')!;
  const m = mask.getContext('2d')!;
  f.setTransform(1, 0, 0, 1, 0, 0);
  f.clearRect(0, 0, FACE_W, FACE_H);
  spaced(f, 0);
  m.setTransform(MASK_SCALE, 0, 0, MASK_SCALE, 0, 0);
  m.globalCompositeOperation = 'source-over';
  m.fillStyle = '#000';
  m.fillRect(0, 0, FACE_W, FACE_H);
  m.globalCompositeOperation = 'lighter';

  // ---- window: mask, a rim of metal, and a shadow inside the cut
  m.fillStyle = '#0f0';
  windowPath(m);
  m.fill();
  m.strokeStyle = '#f00';
  m.lineWidth = 7;
  windowPath(m, 13);
  m.stroke();
  m.lineWidth = 2.5;
  windowPath(m, 25);
  m.stroke();
  f.save();
  windowPath(f);
  f.clip();
  f.shadowColor = 'rgba(0,0,0,.85)';
  f.shadowBlur = 46;
  f.lineWidth = 30;
  f.strokeStyle = 'rgba(0,0,0,.9)';
  windowPath(f, 16);
  f.stroke();
  f.restore();

  // ---- the gem at the keystone, in a metal collar
  m.globalCompositeOperation = 'source-over';
  m.fillStyle = '#000';
  m.beginPath();
  m.arc(GEM.x, GEM.y, GEM.r + 16, 0, Math.PI * 2);
  m.fill();
  m.fillStyle = '#f00';
  m.beginPath();
  m.arc(GEM.x, GEM.y, GEM.r + 13, 0, Math.PI * 2);
  m.fill();
  m.fillStyle = '#00f';
  m.beginPath();
  m.arc(GEM.x, GEM.y, GEM.r, 0, Math.PI * 2);
  m.fill();
  m.globalCompositeOperation = 'lighter';

  // ---- title
  const left = 82, right = 918, width = right - left;
  let size = 68, lines: string[] = [];
  for (const s of [68, 61, 54, 48, 43]) {
    size = s;
    f.font = `600 ${s}px ${FONT.title}`;
    lines = wrap(f, pr.title, width);
    if (lines.length <= 2) break;
  }
  lines = lines.slice(0, 3);
  const lh = Math.round(size * 1.12);
  const titleTop = 750;
  const plate = f.createLinearGradient(0, titleTop - 20, 0, titleTop + lines.length * lh + 70);
  plate.addColorStop(0, 'rgba(8,6,8,0)');
  plate.addColorStop(0.18, 'rgba(8,6,8,.5)');
  plate.addColorStop(1, 'rgba(8,6,8,.5)');
  f.fillStyle = plate;
  f.fillRect(46, titleTop - 20, FACE_W - 92, lines.length * lh + 96);
  f.textBaseline = 'alphabetic';
  f.textAlign = 'left';
  f.shadowColor = 'rgba(0,0,0,.9)';
  f.shadowBlur = 10;
  f.shadowOffsetY = 3;
  f.fillStyle = BONE;
  lines.forEach((l, i) => f.fillText(l, left, titleTop + size * 0.84 + i * lh));
  f.shadowColor = 'transparent';
  f.shadowBlur = 0;
  f.shadowOffsetY = 0;
  // ---- type line: project and kind on the left, tier on the right
  const typeY = titleTop + lines.length * lh + 44;
  f.font = `700 31px ${FONT.body}`;
  spaced(f, 3.5);
  f.fillStyle = 'rgba(244,234,217,.82)';
  f.fillText(`${projectName} · ${pr.kind}`.toUpperCase(), left, typeY);
  spaced(f, 0.5);
  f.font = `500 46px ${FONT.display}`;
  f.textAlign = 'right';
  f.fillStyle = tier.accent;
  f.shadowColor = 'rgba(0,0,0,.8)';
  f.shadowBlur = 8;
  f.fillText(tier.label, right, typeY + 4);
  f.shadowColor = 'transparent';
  f.shadowBlur = 0;
  spaced(f, 0);
  f.textAlign = 'left';

  // ---- text panel: bone, recessed
  const px = 64, pw = FACE_W - 128, pTop = typeY + 26, pBot = 1282, ph = pBot - pTop;
  const g = f.createLinearGradient(0, pTop, 0, pBot);
  g.addColorStop(0, '#f3e9d6');
  g.addColorStop(1, '#e3d4b8');
  f.fillStyle = g;
  rr(f, px, pTop, pw, ph, 22);
  f.fill();
  f.save();
  rr(f, px, pTop, pw, ph, 22);
  f.clip();
  f.shadowColor = 'rgba(60,35,10,.55)';
  f.shadowBlur = 26;
  f.lineWidth = 14;
  f.strokeStyle = 'rgba(60,35,10,.5)';
  rr(f, px - 7, pTop - 7, pw + 14, ph + 14, 28);
  f.stroke();
  f.restore();
  m.strokeStyle = '#f00';
  m.lineWidth = 3;
  rr(m, px - 9, pTop - 9, pw + 18, ph + 18, 30);
  m.stroke();

  const flag = flagFor(pr);
  const tx = px + 34, tw = pw - 68;
  let layout: { draw: () => void; height: number } = { draw: () => {}, height: 0 };
  for (const s of [1, 0.93, 0.86, 0.8, 0.74, 0.68]) {
    const bodyPx = Math.round(45 * s), flagPx = Math.round(38 * s), whyPx = Math.round(38 * s);
    f.font = `500 ${bodyPx}px ${FONT.body}`;
    const body = wrap(f, pr.what, tw);
    f.font = `700 ${flagPx}px ${FONT.body}`;
    const fl = flag ? wrap(f, flag.text, tw - 30) : [];
    f.font = `italic 400 ${whyPx}px ${FONT.title}`;
    const why = pr.why ? wrap(f, pr.why, tw) : [];
    const bl = bodyPx * 1.2, fll = flagPx * 1.2, wl = whyPx * 1.26;
    const height = body.length * bl + (fl.length ? 16 * s + fl.length * fll : 0) + (why.length ? 44 * s + why.length * wl : 0);
    layout = {
      height,
      draw: () => {
        let y = pTop + (ph - height) / 2;
        f.textBaseline = 'top';
        f.fillStyle = INK;
        f.font = `500 ${bodyPx}px ${FONT.body}`;
        for (const l of body) {
          f.fillText(l, tx, y);
          y += bl;
        }
        if (fl.length) {
          y += 16 * s;
          const colour = flag!.hard ? '#a4251b' : '#6a4a10';
          f.fillStyle = colour;
          f.fillRect(tx, y + 2, 7, fl.length * fll - 8);
          f.font = `700 ${flagPx}px ${FONT.body}`;
          for (const l of fl) {
            f.fillText(l, tx + 30, y);
            y += fll;
          }
        }
        if (why.length) {
          y += 22 * s;
          const rule = f.createLinearGradient(tx, 0, tx + tw, 0);
          rule.addColorStop(0, 'rgba(70,45,15,.55)');
          rule.addColorStop(1, 'rgba(70,45,15,0)');
          f.fillStyle = rule;
          f.fillRect(tx, y - 1, tw, 2);
          y += 22 * s;
          f.fillStyle = '#5b4630';
          f.font = `italic 400 ${whyPx}px ${FONT.title}`;
          for (const l of why) {
            f.fillText(l, tx, y);
            y += wl;
          }
        }
      },
    };
    if (height <= ph - 44) break;
  }
  layout.draw();

  // ---- footer: number, size, checks
  const fy = 1336;
  f.fillStyle = 'rgba(8,6,8,.5)';
  rr(f, 64, fy - 34, FACE_W - 128, 68, 34);
  f.fill();
  f.textBaseline = 'middle';
  f.fillStyle = BONE;
  f.font = `700 46px ${FONT.display}`;
  f.textAlign = 'left';
  f.fillText(`#${pr.number}`, 92, fy + 2);
  const numW = f.measureText(`#${pr.number}`).width;
  f.font = `500 34px ${FONT.body}`;
  f.fillStyle = 'rgba(244,234,217,.9)';
  f.fillText(`+${pr.additions} −${pr.deletions} · ${plural(pr.files, 'file')}`, 92 + numW + 26, fy + 2);
  const cc = pr.checks === 'pass' ? '#62dfa8' : pr.checks === 'fail' ? '#ff7a78' : '#f6c463';
  f.textAlign = 'right';
  f.fillStyle = cc;
  f.font = `700 31px ${FONT.body}`;
  const label = checksLabel(pr);
  f.fillText(label, right - 12, fy + 2);
  const lw = f.measureText(label).width;
  const cx = right - 12 - lw - 26;
  f.beginPath();
  if (pr.checks === 'pass') {
    f.arc(cx, fy, 11, 0, Math.PI * 2);
    f.fill();
  } else if (pr.checks === 'fail') {
    f.lineWidth = 6;
    f.strokeStyle = cc;
    f.moveTo(cx - 10, fy - 10);
    f.lineTo(cx + 10, fy + 10);
    f.moveTo(cx + 10, fy - 10);
    f.lineTo(cx - 10, fy + 10);
    f.stroke();
  } else {
    f.lineWidth = 5;
    f.strokeStyle = cc;
    f.arc(cx, fy, 10, -1.2, 3.4);
    f.stroke();
  }
  f.textAlign = 'left';
}

/** Draws one of the sigils as strokes: the brand mark (-1) or a project's. */
function sigil(ctx: CanvasRenderingContext2D, which: number, cx: number, cy: number, R: number, w: number) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineWidth = w;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const ring = (r: number, lw = w) => {
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = w;
  };
  if (which === 0) {
    // compass: Pilot finds the way
    ring(R);
    ring(R * 0.86, w * 0.45);
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2, r0 = R * (i % 4 ? 0.92 : 0.9), r1 = R * 0.98;
      ctx.lineWidth = w * (i % 4 ? 0.35 : 0.7);
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
      ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.stroke();
    }
    ctx.lineWidth = w;
    const star = (len: number, wid: number, off: number) => {
      for (let i = 0; i < 4; i++) {
        const a = off + (i * Math.PI) / 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * len, Math.sin(a) * len);
        ctx.lineTo(Math.cos(a + Math.PI / 2) * wid, Math.sin(a + Math.PI / 2) * wid);
        ctx.lineTo(Math.cos(a + Math.PI) * wid * 0.2, Math.sin(a + Math.PI) * wid * 0.2);
        ctx.lineTo(Math.cos(a - Math.PI / 2) * wid, Math.sin(a - Math.PI / 2) * wid);
        ctx.closePath();
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
        ctx.stroke();
      }
    };
    star(R * 0.5, R * 0.11, Math.PI / 4);
    star(R * 0.8, R * 0.15, -Math.PI / 2);
    ring(R * 0.07);
  } else if (which === 1) {
    // braided streams: Channels carries the talk
    ring(R);
    ring(R * 0.9, w * 0.45);
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.84, 0, Math.PI * 2);
    ctx.clip();
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      for (let i = 0; i <= 60; i++) {
        const x = -R + (i / 60) * 2 * R;
        const y = Math.sin((x / R) * Math.PI * 1.5 + (k * Math.PI * 2) / 3) * R * 0.34;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();
    for (const [x, y] of [[-0.56, 0], [0, 0], [0.56, 0], [-0.28, -0.62], [0.28, 0.62]]) {
      ctx.beginPath();
      ctx.arc(x * R, y * R, R * 0.045, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // the find: a cut crystal over the horizon, light breaking behind it
    const hy = R * 0.42;
    ctx.beginPath();
    ctx.moveTo(-R, hy);
    ctx.lineTo(R, hy);
    ctx.stroke();
    for (const r of [0.5, 0.68, 0.86]) {
      ctx.lineWidth = w * (r === 0.5 ? 1 : 0.5);
      ctx.beginPath();
      ctx.arc(0, hy, R * r, Math.PI, Math.PI * 2);
      ctx.stroke();
    }
    ctx.lineWidth = w * 0.6;
    for (let i = 1; i < 12; i++) {
      const a = Math.PI + (i / 12) * Math.PI;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * R * 0.92, hy + Math.sin(a) * R * 0.92);
      ctx.lineTo(Math.cos(a) * R * (i % 2 ? 1.02 : 1.12), hy + Math.sin(a) * R * (i % 2 ? 1.02 : 1.12));
      ctx.stroke();
    }
    ctx.lineWidth = w;
    const top = -R * 0.62, mid = -R * 0.12, bot = hy + R * 0.32, hw = R * 0.26;
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.moveTo(0, top); ctx.lineTo(hw, mid); ctx.lineTo(hw * 0.7, bot - R * 0.14); ctx.lineTo(0, bot); ctx.lineTo(-hw * 0.7, bot - R * 0.14); ctx.lineTo(-hw, mid);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.moveTo(0, top); ctx.lineTo(hw, mid); ctx.lineTo(hw * 0.7, bot - R * 0.14); ctx.lineTo(0, bot); ctx.lineTo(-hw * 0.7, bot - R * 0.14); ctx.lineTo(-hw, mid);
    ctx.closePath();
    ctx.stroke();
    ctx.lineWidth = w * 0.55;
    ctx.beginPath();
    ctx.moveTo(-hw, mid); ctx.lineTo(0, mid + R * 0.1); ctx.lineTo(hw, mid);
    ctx.moveTo(0, top); ctx.lineTo(0, mid + R * 0.1); ctx.lineTo(0, bot);
    ctx.stroke();
  }
  ctx.restore();
}

/** The back every card shares. Red channel: inlaid metal. */
export function paintBack(): HTMLCanvasElement {
  const c = makeCanvas(FACE_W, FACE_H);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, FACE_W, FACE_H);
  ctx.strokeStyle = '#f00';
  ctx.fillStyle = '#f00';
  ctx.lineWidth = 7;
  rr(ctx, 46, 46, FACE_W - 92, FACE_H - 92, 46);
  ctx.stroke();
  ctx.lineWidth = 2.5;
  rr(ctx, 68, 68, FACE_W - 136, FACE_H - 136, 32);
  ctx.stroke();
  // engraved rosette, the way banknotes are cut: one curve, turned many times
  const cx = 500, cy = 700;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineWidth = 1.6;
  ctx.globalAlpha = 0.75;
  for (let k = 0; k < 36; k++) {
    ctx.rotate((Math.PI * 2) / 36);
    ctx.beginPath();
    for (let i = 0; i <= 240; i++) {
      const t = (i / 240) * Math.PI * 2;
      const r = 250 + 70 * Math.sin(t * 7) + 26 * Math.sin(t * 19);
      const x = Math.cos(t) * r * 0.42, y = Math.sin(t) * r;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.restore();
  // the medallion in the middle, cut clean
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath();
  ctx.arc(cx, cy, 176, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(cx, cy, 176, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 160, 0, Math.PI * 2);
  ctx.stroke();
  sigil(ctx, -1, cx, cy + 6, 118, 6);
  // the outer field: a fine lattice between the frame and the rosette
  ctx.save();
  rr(ctx, 68, 68, FACE_W - 136, FACE_H - 136, 32);
  ctx.clip();
  ctx.globalAlpha = 0.22;
  ctx.lineWidth = 1.2;
  for (let x = -FACE_H; x < FACE_W + FACE_H; x += 26) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + FACE_H, FACE_H); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x, FACE_H); ctx.lineTo(x + FACE_H, 0); ctx.stroke();
  }
  ctx.restore();
  for (const [x, y] of [[112, 112], [888, 112], [112, 1288], [888, 1288]]) {
    ctx.beginPath();
    ctx.moveTo(x, y - 18); ctx.lineTo(x + 18, y); ctx.lineTo(x, y + 18); ctx.lineTo(x - 18, y);
    ctx.closePath();
    ctx.fill();
  }
  return c;
}

export const PACK_W = 800;
export const PACK_H = 1240;

/** Foil printing plates: red for metal, green for ivory and blue for shadow ink. */
export function paintPack(c: HTMLCanvasElement, name: string, sigilId: number, count: number, sample: boolean) {
  const ctx = c.getContext('2d')!;
  ctx.save();
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, PACK_W, PACK_H);
  const gold = '#f00', ink = '#00e', ivory = '#0f0';
  const path = (d: string, fill: string, width = 0) => {
    const p = new Path2D(d);
    if (fill) { ctx.fillStyle = fill; ctx.fill(p); }
    if (width) { ctx.strokeStyle = gold; ctx.lineWidth = width; ctx.stroke(p); }
  };
  const disc = (x: number, y: number, r: number, color: string, width = 0) => {
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    if (color) { ctx.fillStyle = color; ctx.fill(); }
    if (width) { ctx.strokeStyle = gold; ctx.lineWidth = width; ctx.stroke(); }
  };
  const star = (x: number, y: number, r: number) => {
    ctx.save(); ctx.translate(x,y); ctx.scale(r,r);
    path('M0 -1 Q.07 -.08 .72 0 Q.07 .08 0 1 Q-.07 .08 -.72 0 Q-.07 -.08 0 -1',gold);
    ctx.restore();
  };
  ctx.translate(400, 0);
  ctx.strokeStyle = ivory; ctx.lineWidth = 3; ctx.setLineDash([12,10]);
  ctx.beginPath(); ctx.moveTo(-350,124); ctx.lineTo(350,124); ctx.stroke(); ctx.setLineDash([]);
  path('M-400 104 L-356 124 -400 144 M400 104 L356 124 400 144',ivory);
  path('M-333 211 L-283 161 H283 L333 211 V1062 L283 1112 H-283 L-333 1062Z','',4);
  path('M-318 216 L-278 176 H278 L318 216 V1057 L278 1097 H-278 L-318 1057Z','',1.8);
  let seed = 53 + sigilId;
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let i=0;i<180;i++) disc(rand()*608-304,272+rand()*539,1+rand()*2,'#f009');
  for (const side of [-1,1]) {
    ctx.save(); ctx.scale(side,1);
    star(273,231,27); star(229,318,13); star(281,399,32); star(257,734,21); star(287,658,12);
    path('M123 233 H235 L209 238 H123Z M300 1010 L281 1030 V1057 H252 L225 1082 H300Z',gold);
    ctx.restore();
  }
  // A celestial dial behind the owl
  ctx.save(); ctx.translate(0,553);
  disc(0,0,235,'#008',4); disc(0,0,225,'',2);
  for(let i=0;i<120;i++){
    ctx.rotate(Math.PI/60);
    ctx.fillStyle=gold;
    ctx.fillRect(-1.5,-222,3,i%5?9:22);
  }
  disc(0,0,190,'#005',3);
  ctx.restore();
  star(0,307,41);
  // Mirrored engraving. Each feather has a separate cut edge and vane.
  for(const side of [-1,1]){
    ctx.save(); ctx.scale(side,1);
    path('M0 395 Q74 362 182 414 Q170 542 124 613 Q97 705 0 798',ink,6);
    for(let i=0;i<6;i++){
      ctx.save(); ctx.translate(i*23, -i*14);
      path('M74 566 Q165 514 192 488 Q178 604 25 725 Q108 628 74 566Z',ink,5);
      path('M171 531 Q154 594 73 673 Q145 583 171 531',gold);
      ctx.restore();
    }
    path('M0 425 Q101 383 215 354 Q171 417 165 505 Q164 582 0 701',ink,5);
    path('M0 457 Q78 393 204 366 Q175 413 144 427 Q172 441 147 518 Q113 593 0 633', '#004',5);
    disc(79,494,68,ink,6); disc(79,494,51,gold); disc(79,494,31,ink);
    disc(68,481,10,ivory);
    path('M0 462 Q73 400 210 359 Q175 419 100 439 Q38 460 0 506Z',gold);
    path('M0 474 Q72 425 169 390 Q126 419 72 438Z',ink);
    path('M14 604 Q108 574 152 537 Q128 592 14 627Z M11 653 L95 607 L11 675Z M9 698 L64 662 L9 725Z',gold);
    ctx.restore();
  }
  path('M0 497 L27 547 0 609 -27 547Z',gold);
  path('M0 519 L15 547 0 583Z',ink);
  path('M0 349 L30 398 0 441 -30 398Z',ink,4);
  star(0,397,29);
  const band=ctx.createLinearGradient(0,775,0,1120);
  band.addColorStop(0,'#00f0'); band.addColorStop(.35,'#00fc'); band.addColorStop(1,'#00f5');
  ctx.fillStyle=band; ctx.fillRect(-315,775,630,318);
  ctx.textAlign='center'; ctx.textBaseline='middle';
  ctx.fillStyle=ivory; ctx.font=`700 38px ${FONT.body}`;
  spaced(ctx,7); ctx.fillText('DECKOWL',4,235,216); spaced(ctx,0);
  ctx.font=`700 168px ${FONT.display}`;
  ctx.fillText(name,0,882,557);
  path('M-236 981 L-26 978 V984Z M236 981 L26 978 V984Z',gold);
  star(0,981,22);
  ctx.font=`700 36px ${FONT.body}`; spaced(ctx,6);
  ctx.fillStyle=ivory;
  ctx.fillText((count ? plural(count,'card') : 'empty').toUpperCase() + (sample ? ' · SAMPLE' : ''),3,1038,475);
  ctx.restore();
}
