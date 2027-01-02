// The magic show (task 26): one command that plays night, golden sparks, opening doors and a camera tour.
// Display only. Any touch, key, edit or other command stops it.
import * as THREE from "three";
import { HE } from "./strings.he.js";

const SWIRL = 340, BURST = 300;
export const REDUCED = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.classList.contains("a11y-calm");

/** A four-pointed star, drawn in code. */
function starTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(32, 32, 1, 32, 32, 30);
  grad.addColorStop(0, "#fffbe8");
  grad.addColorStop(0.35, "#ffc94a");
  grad.addColorStop(1, "rgba(224,165,43,0)");
  g.fillStyle = grad;
  g.beginPath();
  [[32, 0], [39, 25], [64, 32], [39, 39], [32, 64], [25, 39], [0, 32], [25, 25]].forEach(([x, y], i) => g[i ? "lineTo" : "moveTo"](x, y));
  g.fill();
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const noise = (i, k) => (((Math.sin(i * 12.9898 + k * 78.233) * 43758.5453) % 1) + 1) % 1;  // repeatable 0..1

export class MagicShow {
  /** hooks: run(commandId), caption(text), end(finished) */
  constructor(viewer, hooks) {
    this.viewer = viewer;
    this.hooks = hooks;
    this.texture = starTexture();
    this.timers = [];
    this.effects = new Set();
    this.playing = false;
  }

  play() {
    this.stop();
    const { run, caption } = this.hooks;
    if (REDUCED()) {  // no flying or sweeping: just the night and the open doors
      run("night");
      run("open");
      return false;
    }
    this.playing = true;
    const at = (ms, step) => this.timers.push(setTimeout(step, ms));
    run("close");
    run("night");
    run("fit");
    this.viewer.move({ zoom: 0.86, ms: 900 });
    caption(HE.magicShow1);
    at(900, () => this._swirl(4200));
    at(2900, () => { caption(HE.magicShow2); run("open"); this._burst(2600, BURST); });
    at(3400, () => this.viewer.move({ yaw: -0.55, zoom: 0.68, ms: 2200 }));
    at(5700, () => { caption(""); this.viewer.move({ yaw: 1.1, ms: 3000 }); });
    at(6200, () => this._swirl(4000));
    at(8800, () => this.viewer.move({ yaw: -0.55, zoom: 1.47, ms: 1800 }));
    at(10600, () => { caption(HE.magicShow3); this._burst(2000, BURST); });
    at(12600, () => this.stop(true));
    return true;
  }

  /** A small sparkle that answers a single spoken command. */
  puff() { if (!this.playing && !REDUCED()) this._burst(900, 50); }

  stop(finished = false) {
    this.timers.forEach(clearTimeout);
    this.timers = [];
    [...this.effects].forEach((end) => end());
    if (!this.playing) return;
    this.playing = false;
    this.viewer.halt();
    this.hooks.caption("");
    this.hooks.end(finished);
  }

  _box() {
    const box = new THREE.Box3().setFromObject(this.viewer.root);
    return { box, size: box.getSize(new THREE.Vector3()), center: box.getCenter(new THREE.Vector3()) };
  }

  /** Runs a set of sparks for `ms`, placing each with place(i, progress) → [x, y, z]. */
  _sparks(count, ms, size, place) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    const material = new THREE.PointsMaterial({ map: this.texture, size, transparent: true, depthWrite: false });
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    this.viewer.scene.add(points);
    let frame;
    const end = () => {
      cancelAnimationFrame(frame);
      this.viewer.scene.remove(points);
      geometry.dispose();
      material.dispose();
      this.effects.delete(end);
    };
    const start = performance.now(), position = geometry.attributes.position;
    const tick = (now) => {
      const p = Math.max(0, now - start) / ms;
      if (p >= 1) return end();
      for (let i = 0; i < count; i++) position.setXYZ(i, ...place(i, p));
      position.needsUpdate = true;
      material.opacity = Math.min(1, p * 6, (1 - p) * 3);
      material.size = size * (0.85 + 0.3 * Math.sin(now / 90));
      frame = requestAnimationFrame(tick);
    };
    this.effects.add(end);
    tick(start);
  }

  /** A golden ribbon that winds up around the wardrobe. */
  _swirl(ms) {
    const { box, size, center } = this._box(), radius = Math.max(size.x, size.z) * 0.62;
    this._sparks(SWIRL, ms, 0.2, (i, p) => {
      const lag = i / SWIRL, k = Math.max(0, p * 1.5 - lag * 0.5), angle = k * Math.PI * 5 + lag;
      const r = radius + (noise(i, 1) - 0.5) * 0.18;
      return [center.x + Math.cos(angle) * r, box.min.y + Math.min(1, k) * size.y * 1.08 + (noise(i, 2) - 0.5) * 0.16,
              center.z + Math.sin(angle) * r * 0.7];
    });
  }

  /** Sparks that fly out of the front and fall. */
  _burst(ms, count) {
    const { box, size, center } = this._box();
    this._sparks(count, ms, 0.23, (i, p) => {
      const angle = noise(i, 3) * Math.PI * 2, speed = 0.4 + noise(i, 4) * 1.2, t = p * (ms / 1000);
      return [center.x + (noise(i, 5) - 0.5) * size.x * 0.5 + Math.cos(angle) * speed * t,
              center.y + Math.sin(angle) * speed * t - 0.45 * t * t,
              box.max.z + 0.05 + noise(i, 6) * 0.5 * t];
    });
  }
}
