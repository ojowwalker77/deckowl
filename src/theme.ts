import type { PR, TierName } from './core/types';

/*
 * Art direction: "The Lode".
 * Claude digs; he cracks open what it found.
 * Every card is a polished slab of stone with a window cut into another
 * world. The tier is the mineral: slate, malachite, tidestone, amethyst,
 * sunstone. Warm cave dark instead of navy, mineral colour instead of gold
 * filigree, and all of it drawn by shaders so it moves under his thumb.
 */

export type RGB = [number, number, number];
export const hex = (h: string): RGB => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

export interface Tier {
  name: TierName;
  label: string;
  mineral: string;
  /** UI accent, also the gem and the reveal light */
  accent: string;
  /** inlaid metal */
  metal: string;
  /** diorama palette: high sky, low sky, light, silhouette ink */
  sky: [string, string, string, string];
}

export const TIER: Record<number, Tier> = {
  1: { name: 'common', label: 'Common', mineral: 'Slate', accent: '#b9b3a8', metal: '#8e8a86', sky: ['#1c2232', '#56627e', '#f0dfc0', '#0b0d15'] },
  2: { name: 'uncommon', label: 'Uncommon', mineral: 'Malachite', accent: '#5fd6a2', metal: '#d18a58', sky: ['#0b2f31', '#3f9a7c', '#f4f1b4', '#041a19'] },
  3: { name: 'rare', label: 'Rare', mineral: 'Tidestone', accent: '#63c5ff', metal: '#cfdde6', sky: ['#07204f', '#2a86bd', '#d9f6ff', '#040f2a'] },
  4: { name: 'epic', label: 'Epic', mineral: 'Amethyst', accent: '#cf8dff', metal: '#f0b6c6', sky: ['#230b4d', '#b3439b', '#ffd4f2', '#110425'] },
  5: { name: 'legendary', label: 'Legendary', mineral: 'Sunstone', accent: '#ffc24d', metal: '#ffd98a', sky: ['#4a1005', '#ec7f1f', '#fff2b8', '#220703'] },
};

export interface ProjectLook {
  /** foil colours, dark to light */
  foil: [string, string, string];
  /** 0 compass (Pilot), 1 braided streams (Channels), 2 facets (anything else) */
  sigil: number;
}
const LOOKS: Record<string, ProjectLook> = {
  pilot: { foil: ['#06343a', '#0f8f86', '#ff9a52'], sigil: 0 },
  channels: { foil: ['#3a0b3f', '#c0398f', '#5fe0e6'], sigil: 1 },
};
const hsl = (h: number, s: number, l: number): string => {
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
};
/** Pilot and Channels have their own foil; every other repo gets one from its name. */
export const projectLook = (id: string): ProjectLook => {
  const short = id.split('/').pop() ?? id;
  if (LOOKS[short]) return LOOKS[short];
  let h = 7;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const hue = (h % 360) / 360;
  return { foil: [hsl(hue, 0.7, 0.11), hsl(hue, 0.6, 0.36), hsl((hue + 0.42) % 1, 0.8, 0.64)], sigil: 2 };
};

/** Which diorama a kind of change gets. */
const SCENES: Record<string, number> = {
  speed: 0, motion: 0, // comet
  security: 1, // bastion with a ward
  cleanup: 2, resources: 2, // the great tree
  tests: 3, agents: 3, clarity: 3, // lighthouse
  access: 4, control: 4, // the open arch
  fix: 5, // the mended bridge
  docs: 6, polish: 6, // rune stones
  gestures: 7, joy: 7, // lanterns
};
export const sceneFor = (pr: PR): number => SCENES[pr.kind.toLowerCase()] ?? pr.number % 8;

/** A stable 0..1 number per card, so its art is the same every time he sees it. */
export const seedFor = (pr: PR): number => {
  let h = 2166136261 ^ pr.number;
  for (const c of pr.project) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
};

export const FONT = {
  display: '"Grenze Gotisch", "Texturina", Georgia, serif',
  title: '"Texturina", Georgia, "Times New Roman", serif',
  body: '"Alegreya Sans", "Segoe UI", system-ui, sans-serif',
};

export const ACTION_COLOR = { merge: '#58dca4', close: '#ee6a70', changes: '#f4b950' } as const;
