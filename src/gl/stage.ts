import * as THREE from 'three';
import { tick } from '../anim';
import { Backdrop } from './backdrop';
import { CARD_H } from './card';
import { Particles } from './particles';

export interface Rect {
  x: number; y: number; w: number; h: number;
}

/** The renderer, the camera and the frame loop. Knows nothing about cards. */
export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  readonly backdrop = new Backdrop();
  readonly particles = new Particles();
  /** direction toward the key light, world space */
  readonly light = new THREE.Vector3(-0.35, 0.65, 0.75).normalize();
  time = 0;
  /** screen shake, in world units; decays on its own */
  shake = 0;
  /** CSS px per world unit at the card plane */
  pxPerUnit = 300;
  /** centre of the card area, CSS px */
  center = { x: 0, y: 0 };
  width = 1;
  height = 1;
  private dpr = 1;
  private maxDpr: number;
  private frames: ((dt: number, time: number) => void)[] = [];
  private last = 0;
  private slow = 0;
  private fast = 0;
  private raf = 0;
  private area: Rect = { x: 0, y: 0, w: 1, h: 1 };

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x0d090c, 1);
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // shaders write display colour directly
    this.maxDpr = Math.min(window.devicePixelRatio || 1, 2);
    this.dpr = this.maxDpr;
    this.scene.add(this.backdrop.mesh, this.particles.points);
    this.camera.position.set(0, 0, 6);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) cancelAnimationFrame(this.raf);
      else this.start();
    });
  }

  /** The part of the page the card may fill, in CSS px. */
  setArea(area: Rect, width: number, height: number) {
    this.area = area;
    this.width = width;
    this.height = height;
    this.layout();
  }

  private layout() {
    const { area, width, height } = this;
    // leave a band above the card for the tier's name when there is height to spare
    const cardH = Math.max(120, Math.min(area.h * 0.86, (area.w * 0.9) * CARD_H, 720));
    this.pxPerUnit = cardH / CARD_H;
    this.center = { x: area.x + area.w / 2, y: area.y + Math.max(area.h / 2, area.h - cardH / 2 - area.h * 0.03) };
    const fov = (this.camera.fov * Math.PI) / 180;
    this.camera.position.z = height / this.pxPerUnit / (2 * Math.tan(fov / 2));
    this.camera.aspect = width / height;
    this.camera.setViewOffset(width, height, width / 2 - this.center.x, height / 2 - this.center.y, width, height);
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(width, height, false);
    const u = this.backdrop.u;
    u.uRes.value.set(width * this.dpr, height * this.dpr);
    u.uCenter.value.set(this.center.x * this.dpr, (height - this.center.y) * this.dpr);
    u.uScale.value = this.pxPerUnit * this.dpr;
    this.particles.setPixelScale(this.pxPerUnit * this.dpr * this.camera.position.z);
  }

  /** CSS px (from the card centre) to world units on the card plane. */
  toWorld(dxPx: number, dyPx: number): { x: number; y: number } {
    return { x: dxPx / this.pxPerUnit, y: -dyPx / this.pxPerUnit };
  }
  /** Half the visible width / height in world units, measured from the card centre. */
  get reach() {
    return { left: this.center.x / this.pxPerUnit, right: (this.width - this.center.x) / this.pxPerUnit, up: this.center.y / this.pxPerUnit, down: (this.height - this.center.y) / this.pxPerUnit };
  }

  onFrame(fn: (dt: number, time: number) => void) {
    this.frames.push(fn);
  }

  start() {
    cancelAnimationFrame(this.raf);
    this.last = performance.now();
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      const raw = (now - this.last) / 1000;
      this.last = now;
      const dt = Math.min(raw, 0.05);
      this.adapt(raw);
      this.frame(dt);
    };
    this.raf = requestAnimationFrame(loop);
  }

  /** Tests and screenshots: stop the clock and move it by hand. */
  manual() {
    cancelAnimationFrame(this.raf);
    this.start = () => {};
  }
  advance(seconds: number) {
    const n = Math.max(1, Math.round(seconds * 60));
    for (let i = 0; i < n; i++) this.frame(1 / 60, i === n - 1);
  }

  /** One step of everything. */
  frame(dt: number, draw = true) {
    this.time += dt;
    tick(dt);
    for (const fn of this.frames) fn(dt, this.time);
    this.backdrop.u.uTime.value = this.time;
    this.particles.update(this.time);
    if (this.shake > 0.0005) {
      this.scene.position.set((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake, 0);
      this.shake *= Math.pow(0.002, dt);
    } else if (this.scene.position.lengthSq() > 0) this.scene.position.set(0, 0, 0);
    if (draw) this.renderer.render(this.scene, this.camera);
  }

  /** Drops resolution when the device can't hold the frame rate, and climbs back when it can. */
  private adapt(dt: number) {
    if (dt > 0.03) this.slow++;
    else if (dt < 0.019) this.fast++;
    if (this.slow > 24 && this.dpr > 1) {
      this.dpr = Math.max(1, this.dpr - 0.25);
      this.slow = this.fast = 0;
      this.layout();
    } else if (this.fast > 600) {
      if (this.slow < 4 && this.dpr < this.maxDpr) {
        this.dpr = Math.min(this.maxDpr, this.dpr + 0.25);
        this.layout();
      }
      this.slow = this.fast = 0;
    }
  }

  /** Pin the resolution (screenshots, tests). */
  lockDpr(dpr: number) {
    this.maxDpr = this.dpr = dpr;
    this.adapt = () => {};
    this.layout();
  }
}
