// Dev-only art sheet (npm run dev, then /lab.html). Not part of the build.
import '../fonts.css';
import { Stage } from '../gl/stage';
import { FONT } from '../theme';
import { lab } from './lab';

const fonts = [`700 40px ${FONT.display}`, `500 40px ${FONT.display}`, `600 40px ${FONT.title}`, `italic 400 40px ${FONT.title}`, `500 40px ${FONT.body}`, `700 40px ${FONT.body}`];
await Promise.all(fonts.map((f) => document.fonts.load(f)));
const stage = new Stage(document.getElementById('gl') as HTMLCanvasElement);
const q = new URLSearchParams(location.search);
if (q.get('dpr')) stage.lockDpr(Number(q.get('dpr')));
lab(stage, q);
stage.start();
