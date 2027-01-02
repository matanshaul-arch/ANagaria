// Interactive 3D wardrobe (D06/FR-06). Geometry is rebuilt from the configuration state only.
// Visualization, not a manufacturing drawing.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/addons/renderers/CSS2DRenderer.js";
import { CAT, chooseShelf } from "./cat.js";
import { Cat } from "./cat-model.js";
import { buildReach } from "./apprentice.js";
import { shirtLength, shirtXs, TOWEL_H, TOWEL_W, towelStacks } from "./clothes.js";
import { buildHall, buildWand } from "./enchanted.js";
import { lightAt, NOON } from "./daylight.js";
import { cellHeights, cellWidth, doorCount, hasRail } from "./geometry.js";
import { reachOf, STOOL_CM, tooHigh } from "./reach.js";
import { buildSky } from "./sky.js";
import { anyDoor, doorKey, drawerKey, pullOut, setAll, sync, toggleDoor, toggleDrawer, whisperingDrawer } from "./openings.js";
import { buildWhisper, Sparks } from "./sparks.js";
import { clearance, EYE, floorPlan, settle, walk } from "./walk.js";
import { buildContents, Flight } from "./packed-clothes.js";
import { isDrawerPart, partBox } from "./parts.js";
import { Spotlight } from "./spotlight.js";
import { HE } from "./strings.he.js";

const PART_KINDS = ["body", "dividers", "shelves", "drawers", "doors"];  // the order a wall is assembled in
const M = (mm) => mm / 1000;
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#888";
// The device setting or the site's "stop animations" preference (js/prefs.js) turns motion off.
const REDUCED = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.classList.contains("a11y-calm");
// Assembly animation ("how it is built"): total length (4 seconds at most, less one slow frame), door opening at its end, drop height in metres, camera sweep in radians.
const ASSEMBLY = { ms: 3950, doorsMs: 700, drop: 2.2, sweep: 0.9, cameraInMs: 600 };
// Walking inside a walk-in closet: what one press does (metres or radians), and the speed per second while held.
const WALK = {
  forward: { move: 1, step: 0.4, speed: 1.3 }, back: { move: -1, step: 0.4, speed: 1.3 },
  left: { yaw: 1, step: Math.PI / 12, speed: 1.5 }, right: { yaw: -1, step: Math.PI / 12, speed: 1.5 },
  up: { pitch: 1, step: 0.2, speed: 0.9 }, down: { pitch: -1, step: 0.2, speed: 0.9 },
};
const WALK_IN_MS = 900, LOOK_MS = 350, REPEAT_MS = 350, MAX_PITCH = 1.2;
const SWING = { door: 0.7, drawer: 0.5, wave: 0.13 };  // seconds: a door, a drawer, and the delay between doors that open one after another
const clamp01 = (t) => Math.max(0, Math.min(1, t));
const ease = (t) => 1 - Math.pow(1 - t, 3); // close to cubic-bezier(.2,.7,.2,1)

function woodTexture(color, edge) {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d");
  g.fillStyle = color;
  g.fillRect(0, 0, 256, 256);
  g.globalAlpha = 0.18;
  g.strokeStyle = edge;
  for (let i = 0; i < 26; i++) {
    g.lineWidth = 1 + (i % 3);
    g.beginPath();
    const y = (i * 256) / 26 + Math.sin(i) * 4;
    g.moveTo(0, y);
    g.bezierCurveTo(80, y + 6 * Math.sin(i * 1.7), 170, y - 6 * Math.cos(i), 256, y + 3);
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

// What the mirror door reflects: a stylized bright room (ceiling, walls, floor) with slanted glints.
// A full metal with nothing to reflect renders black. Applied to the mirror material only, not to the scene,
// so the wood, handles and knobs keep their look. The glints are narrow because a door reflects only a few degrees.
function mirrorEnvironment() {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 512;
  const g = c.getContext("2d");
  const room = g.createLinearGradient(0, 0, 0, c.height);
  [[0, "#f6f8f9"], [0.4, "#d3dade"], [0.5, "#b4bec4"], [0.6, "#97a3aa"], [1, "#7d878d"]].forEach(([at, color]) => room.addColorStop(at, color));
  g.fillStyle = room;
  g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = "#ffffff";
  const glints = 32, step = c.width / glints, slant = 0.6 * c.height;
  for (let i = -6; i <= glints + 6; i++) {  // drawn past both edges so the panorama wraps without a seam
    [[0, 6, 0.8], [9, 2, 0.7]].forEach(([dx, width, alpha]) => {
      g.globalAlpha = alpha;
      g.lineWidth = width;
      g.beginPath();
      g.moveTo(i * step + dx + slant / 2, 0);
      g.lineTo(i * step + dx - slant / 2, c.height);
      g.stroke();
    });
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  return tex;
}

// Night lighting: LED strips under the shelves. The light is painted as additive quads just in front of the wood
// instead of real lights: it cannot leak through closed doors, and it costs three draw calls per wall.
const NIGHT = { stage: 0x14110e, led: 0xffecd0, glow: 0xffd2a0, line: 0x8cc4b2 };
const SUN_AWAY = 14, SHADOW_REACH = 7;  // metres: how far the sun stands, and how far from the closet a shadow is computed
const rgb = ([r, g, b]) => new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
const LED_Z = 0.03, LED_REACH = 1.6;  // metres: strip distance from the back panel, and how far its light travels

/** Light falloff by distance from the strip: u = depth distance, v = height distance, both in units of LED_REACH. */
function falloffTexture() {
  const n = 128, px = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const d = Math.min(1, Math.hypot(i, j) / (n - 1));
      px.fill(Math.round((255 * (1 - d) ** 2) / (1 + (d * 2.2) ** 2)), (j * n + i) * 4, (j * n + i) * 4 + 4);
    }
  }
  const tex = new THREE.DataTexture(px, n, n);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.channel = 1;  // its own UVs, so the wood grain keeps the regular ones
  tex.needsUpdate = true;
  return tex;
}

/** Floor under a visitor inside the closet; it fades out, so the room has no hard edge. */
function walkFloor() {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d"), fade = g.createRadialGradient(128, 128, 40, 128, 128, 128);
  fade.addColorStop(0, "#fff");
  fade.addColorStop(1, "#000");
  g.fillStyle = fade;
  g.fillRect(0, 0, 256, 256);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(9, 48), new THREE.MeshStandardMaterial({
    color: 0xa99a84, roughness: 1, alphaMap: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  floor.rotation.x = -Math.PI / 2;
  floor.renderOrder = -1;
  floor.visible = false;
  return floor;
}

/** Collects quads that share a material into one mesh. */
class Quads {
  constructor() { this.pos = []; this.uv = []; this.uv1 = []; }

  /** Corners in order around the quad; `light` gives each corner's [depth, height] distance from the strip in metres. */
  add(corners, light = [[0, 0], [0, 0], [0, 0], [0, 0]]) {
    const uv = [[0, 0], [1, 0], [1, 1], [0, 1]];
    for (const k of [0, 1, 2, 0, 2, 3]) {
      this.pos.push(...corners[k]);
      this.uv.push(...uv[k]);
      this.uv1.push(light[k][0] / LED_REACH, light[k][1] / LED_REACH);
    }
  }

  mesh(material) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setAttribute("uv1", new THREE.Float32BufferAttribute(this.uv1, 2));
    return new THREE.Mesh(geo, material);
  }
}

export class Viewer {
  /** onCat("awake") is called when somebody finds the cat, and onCat("asleep") when it sleeps again (task 23). */
  /** With onTouch, a click on one door or drawer moves only it (task 22). onMove says when a part starts to move or shuts. */
  constructor(container, { onCellClick, onTouch = null, onMove = () => {}, onCat = () => {} }) {
    this.container = container;
    this.onCellClick = onCellClick;
    this.onTouch = onTouch;
    this.onMove = onMove;
    this.onCat = onCat;
    this.cat = null;      // made when it is first needed, and kept through rebuilds so that an edit does not wake it
    this.catSpot = null;
    this.materials = {};
    this.mode = "wood";
    this.open = null;         // which doors and drawers are open (openings.js)
    this.motion = new Map();  // where each of them is now, by key; survives a rebuild
    this.movers = [];
    this.magic = true;
    this.clothesOn = true;
    this.hour = this.hourTarget = NOON;  // see daylight.js; noon is the regular lighting
    this.hourSpeed = 0;
    this.skyOn = false;
    this.structureKey = null;
    this.enchanted = false;  // the hall and the wand, seen only while walking inside
    this.peers = []; this._peerMarks = [];  // designing together (task 29)
    this.reach = null;  // { cm, stool } while "what can I reach?" is open; stays in the page only
    this.lift = this.liftTarget = 0;  // metres the stool has raised the figure

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.setAttribute("aria-hidden", "true");
    container.append(this.renderer.domElement);
    this.labels = new CSS2DRenderer();
    Object.assign(this.labels.domElement.style, { position: "absolute", inset: "0", pointerEvents: "none", zIndex: "1" });
    container.append(this.labels.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.05, 100);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.55;
    this.controls.addEventListener("start", () => this._releaseCamera());
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x8a7a66);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff);  // centred at noon: a side light makes open doors with opposite hinges look like different colours
    this.scene.add(this.sun, this.sun.target);
    // One shadow map, drawn again only when something moved (_moved).
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.sun.shadow.mapSize.setScalar(matchMedia("(pointer: coarse)").matches ? 1024 : 2048);
    this.sun.shadow.normalBias = 0.02;
    Object.assign(this.sun.shadow.camera, { left: -SHADOW_REACH, right: SHADOW_REACH, top: SHADOW_REACH, bottom: -SHADOW_REACH, near: 0.5, far: 45 });
    this.ground = new THREE.Mesh(new THREE.CircleGeometry(SHADOW_REACH * 2, 48), new THREE.ShadowMaterial({ opacity: 0.4 }));  // invisible but for the shadow
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = -0.003;
    this.ground.receiveShadow = true;
    this.scene.add(this.ground);
    this.sky = buildSky();
    this.scene.add(this.sky.group);
    this.grid = new THREE.GridHelper(12, 60, css("--ln"), css("--ln"));
    this.scene.add(this.grid);
    this.floor = walkFloor();
    this.scene.add(this.floor);
    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.sparks = new Sparks();
    this.scene.add(this.sparks.group);
    this.spot = new Spotlight(this.scene, this.camera, this.controls);

    this.lineMat = new THREE.LineBasicMaterial({ color: css("--ink") });
    this.dashMat = new THREE.LineDashedMaterial({ color: css("--ink"), dashSize: 0.03, gapSize: 0.02 });
    this.dimMat = new THREE.LineBasicMaterial({ color: css("--grt") });
    this.metal = new THREE.MeshStandardMaterial({ color: 0xb9bcc0, metalness: 0.9, roughness: 0.3 });
    this.black = new THREE.MeshStandardMaterial({ color: 0x1b1b1b, roughness: 0.5 });
    this.brass = new THREE.MeshStandardMaterial({ color: 0xb08d57, metalness: 0.8, roughness: 0.35 });
    this.mirror = new THREE.MeshStandardMaterial({ color: 0xdfe7ea, metalness: 1, roughness: 0.06, envMap: mirrorEnvironment() });
    this.hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
    this.badMat = new THREE.MeshBasicMaterial({ color: css("--bad"), transparent: true, opacity: 0.22, depthWrite: false });
    this.selMat = new THREE.LineBasicMaterial({ color: css("--gr") });
    this.selFill = new THREE.MeshBasicMaterial({ color: css("--gr"), transparent: true, opacity: 0.22, depthWrite: false });
    this.badLine = new THREE.LineBasicMaterial({ color: css("--bad") });
    // Sample clothes (task 3): fixed soft colors, so a rebuild looks the same.
    this.cloth = [0xf4f1ea, 0xb9d3e6, 0x9ea5ab, 0xd9c3a0].map((color) => new THREE.MeshStandardMaterial({ color, roughness: 0.95 }));
    this.hanger = new THREE.MeshStandardMaterial({ color: 0x6b6f75, roughness: 0.6 });
    this.ledMat = new THREE.MeshBasicMaterial({ color: NIGHT.led, transparent: true, side: THREE.DoubleSide, visible: false });
    this.falloff = falloffTexture();

    this._bindPointer();
    new ResizeObserver(() => this._resize()).observe(container);
    this._resize();
    this._loop();
  }

  setMaterials(list) {
    const glow = (props) => new THREE.MeshBasicMaterial({ alphaMap: this.falloff, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide, visible: false, ...props });
    this.materials = Object.fromEntries(list.map((m) => {
      const map = woodTexture(m.color, m.edge);
      return [m.code, { body: new THREE.MeshStandardMaterial({ map, roughness: 0.75 }),
                        dark: new THREE.MeshStandardMaterial({ color: m.edge, roughness: 0.85 }),
                        glowBody: glow({ map, color: NIGHT.glow }),
                        glowDark: glow({ color: new THREE.Color(m.edge).multiply(new THREE.Color(NIGHT.glow)).multiplyScalar(1.6) }) }];
    }));
  }

  update(data, c, { selected = null, badCells = [], mode = this.mode, doorsOpen = true, clothes = this.clothesOn, hour = NOON, sky = false,
                    magic = this.magic, seed = "", cat = null, contents = null,
                    peers = this.peers || [] } = {}) {
    this.peers = peers;  // cells the others selected (designing together)
    this._endAssembly("update");  // an edit always wins over a running assembly
    this._endFlight();
    this.last = [data, c, { selected, badCells, mode, doorsOpen, clothes, hour, sky, magic, seed, cat, contents }];
    this.data = data;
    this.c = c;
    this.contents = contents;  // task 24: { cells, sizes }, the customer's own clothes instead of the samples
    this.packed = [];
    this.mode = mode;
    this.clothesOn = clothes;
    this.magic = magic;
    if (this.open && this.open.kind !== data.doors) this.motion.clear();  // other doors: nothing to continue from
    this.open = sync(this.open, data, c, doorsOpen);  // doorsOpen is only for doors that are new here; setDoors moves the others
    this.whisperKey = magic && this.onTouch ? whisperingDrawer(data, c, seed) : null;
    this.skyOn = sky;
    this.setHour(hour);
    this._dispose();
    this.movers = [];  // doors and drawers: { key, wall, kind, size, obj, apply }
    this.hits = [];
    this.parts = [];  // { kind, wall, objs } in build order, for the assembly animation
    this.shelves = [];  // where the cat may lie
    this.towels = [];
    this.magic = magic;
    this.marks = [];  // selection and problem highlights, hidden while assembling
    const mat = this.materials[data.material] || Object.values(this.materials)[0];
    this.frames = data.walls.map((wall, wi) => this._wall(data, wall, wi, c, mat, selected, badCells));
    this.root.add(...this.frames);
    this._placeCat(cat);
    this._dims(data);
    this.root.traverse((o) => { if (o.isMesh && (o.userData.solid || o.parent.userData.clothes)) o.castShadow = o.receiveShadow = true; });
    const width = M(data.walls[0].width);
    this.sun.target.position.set(width / 2, 0, 1);
    this.ground.position.x = width / 2;
    this.sky.place(width, M(data.height), M(data.depth));
    this._buildReach();
    this._peerMarks = [];  // disposed with the rest of the model
    this._drawPeers();
    this._badgeObjects = [];  // disposed with the rest of the model
    this._drawBadges();
    this._applyMode();
    const key = `${data.category}:${data.walls.length}`;
    if (this.walk) this._replanWalk(key !== this.structureKey);
    if (key !== this.structureKey) { this.structureKey = key; this.fit(); }
    this.solids = [];  // what a click can meet
    this.root.traverse((o) => { if (o.isMesh && o.userData.solid) this.solids.push(o); });
    this._retarget();
    this._animateDoors(false);  // place rebuilt doors at the current animation point
    this.spot.place(this);
    this.handWand?.refresh();
  }

  /** Is any door open? null when the design has no doors. */
  get doorsOpen() { return this.open?.doors.some((w) => w.length) ? anyDoor(this.open) : null; }

  /** Open or close all the doors. Where single doors can be touched they open one after another, like a wave. */
  setDoors(open) {
    this._endAssembly("skip");
    this.open = setAll(this.data, this.c, open);
    this._retarget(this.onTouch && this.magic ? SWING.wave : 0);
    if (this.walk) this._settleWalk();
  }

  /** Put the doors and drawers back the way an earlier `this.open` had them. */
  restore(state) {
    this.open = state;
    this._retarget();
  }

  /** Open or close one part: { kind: "door", wall, index } or { kind: "drawer", wall, cell, index }. `point` is where it was touched. */
  touch(part, point = null) {
    this._endAssembly("skip");
    const { kind, wall, cell, index } = part, before = this.open;
    const { state, opened, block = null } = kind === "door" ? toggleDoor(before, this.data, this.c, wall, index)
      : toggleDrawer(before, this.data, this.c, wall, cell, index);
    this.open = state;
    const key = kind === "door" ? doorKey(wall, index) : drawerKey(wall, cell, index), mover = this.movers.find((m) => m.key === key);
    if (this.magic && !block && mover && !REDUCED() && this.mode !== "lines") {
      this.sparks.burst(point || new THREE.Box3().setFromObject(mover.obj).getCenter(new THREE.Vector3()));
    }
    this._retarget();
    if (this.walk) this._settleWalk();
    this.onTouch?.({ ...part, opened, block, whisper: opened && this._whispers(key),
                     shut: [...before.drawers].filter((k) => k !== key && !state.drawers.has(k)).length });
  }

  /** Send every door and drawer towards its place in this.open; `wave` delays each door a little more than the one before it. */
  _retarget(wave = 0) {
    const still = REDUCED(), keys = new Set(this.movers.map((m) => m.key));
    [...this.motion.keys()].forEach((k) => { if (!keys.has(k)) this.motion.delete(k); });
    let turn = 0;
    this.movers.forEach((m) => {
      const to = m.kind === "drawer" ? Number(this.open.drawers.has(m.key)) : this.open.doors[m.wall][m.index];
      const now = this.motion.get(m.key);
      if (!now) return this.motion.set(m.key, { value: to, from: to, to, k: 1, wait: 0 });
      if (now.to === to) return;
      Object.assign(now, { from: now.value, to, k: 0, wait: wave * turn++ });
      if (still) this._emit(m, now, to === 0);
    });
    if (still) this._animateDoors(true);
  }

  _emit(m, { to }, shut = false) {
    this.onMove({ kind: m.kind, sliding: this.data.doors === "sliding", opening: to !== 0, shut, size: m.size, whisper: to !== 0 && this._whispers(m.key) });
  }

  /** Is this the enchanted drawer, in a view that shows its light? */
  _whispers(key) { return key === this.whisperKey && this.mode !== "lines"; }

  /** Move what is on its way. A drawer waits for the doors of its wall and for a drawer that
   *  goes in on another wall (they may share a corner), and a door waits for a drawer that is going in. */
  _stepMotion(dt) {
    const at = (m) => this.motion.get(m.key), moving = this.movers.filter((m) => at(m).k < 1);
    if (!moving.length) return;
    moving.forEach((m) => {
      const s = at(m), other = moving.filter((o) => o.wall === m.wall && o.kind !== m.kind);
      const goingIn = (o) => o.kind === "drawer" && at(o).to === 0;
      if (s.k === 0 && (m.kind === "drawer" ? s.to === 1 && (other.length || moving.some((o) => o.wall !== m.wall && goingIn(o))) : other.some(goingIn))) return;
      if ((s.wait -= dt) > 0) return;
      if (s.k === 0) this._emit(m, s);
      s.k = Math.min(1, s.k + dt / SWING[m.kind]);
      s.value = s.k === 1 ? s.to : s.from + (s.to - s.from) * ease(s.k);
      if (s.k === 1 && s.to === 0) this._emit(m, s, true);
    });
    this._animateDoors(false);
  }
  /** Move the light to an hour (daylight.js). `instant` for the automatic day, which already moves in small steps. */
  setHour(hour, { instant = false } = {}) {
    if (hour === this.hourTarget && !instant) return;
    this.hourTarget = hour;
    this.hourSpeed = Math.abs(hour - this.hour) / 0.8;  // any distance takes 0.8 seconds
    if (!instant && !REDUCED()) return;
    this.hour = hour;
    if (this.data) this._applyLight();
  }

  /** Show the sun, the moon, the stars and the candles. */
  setSky(on) { this.skyOn = on; this._applyLight(); }

  /** Something that casts a shadow has moved. */
  _moved() { this.renderer.shadowMap.needsUpdate = true; }

  // ---------- the cat: display only, hidden together with the sample clothes ----------

  /** Put the cat on its shelf. `seed` is the design's number, or null for no cat (the shared page). */
  _placeCat(seed) {
    const spot = seed === null ? null : chooseShelf(this.shelves, seed), key = (s) => s && `${s.wall}:${s.cell}:${s.shelf}:${s.x}`;
    const moved = key(spot) !== key(this.catSpot);
    this.catSpot = spot;
    if (!spot) return;
    this.cat ??= new Cat();
    if (moved) this.cat.sleep();
    this.cat.group.position.set(spot.x, spot.y, spot.z);
    spot.g.add(this.cat.group);
    // The towels it lies on. They come back in the still image, which has no cat.
    this.catTowels = this.towels.filter((t) => t.g === spot.g && t.y === spot.y && Math.abs(t.x - spot.x) < (TOWEL_W + CAT.w) / 2).map((t) => t.mesh);
    this.catTowels.forEach((m) => { m.visible = false; });
  }

  /** The cell of the cat, or null while there is none to see. */
  get catCell() { return this.catSpot && this.cat.group.visible ? { wall: this.catSpot.wall, cell: this.catSpot.cell } : null; }

  /** `show`: whoever used the button did not point at the cat, so make sure that it can be seen. */
  petCat({ show = false } = {}) {
    if (!this.catCell) return;
    this.cat.touch({ sparks: this.magic, delay: [...this.motion.values()].every((s) => s.k === 1) ? 0 : 0.8 });
    this.catShow = show;
    this.onCat("awake");
  }

  _stepCat(dt) {
    if (this.cat.step(dt, { still: REDUCED(), peek: this.magic && lightAt(this.hour).night > 0.5 })) this.onCat("asleep");
    if (!this.catShow || this.cat.wake < 0) return;
    this.catShow = false;
    const at = this.cat.group.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.1, 0));
    const ray = new THREE.Raycaster(this.camera.position, at.clone().sub(this.camera.position).normalize());
    if (this.walk || this._catAt(ray)) return;  // a walking visitor is not moved
    // Something is in the way: stand in front of its shelf.
    this.controls.target.copy(at);
    this.camera.position.copy(at).add(new THREE.Vector3(0.1, 0.2, 1.3).applyQuaternion(this.catSpot.g.quaternion));
  }

  /** Do something as if there were no cat: it must not change what is measured or saved. */
  _withoutCat(fn) {
    const home = this.cat?.group.parent;
    if (!home) return fn();
    this.cat.group.removeFromParent();
    this.catTowels.forEach((m) => { m.visible = true; });
    try { return fn(); } finally {
      home.add(this.cat.group);
      this.catTowels.forEach((m) => { m.visible = false; });
      this._applyClothes();
    }
  }

  /** Did a click meet the cat, with no door or shelf in front of it? */
  _catAt(ray) {
    if (!this.catCell) return false;
    const cat = ray.intersectObject(this.cat.rig, true).find((h) => h.object.isMesh);
    if (!cat) return false;
    const solids = [];
    this.root.traverse((o) => { if (o.isMesh && o.userData.solid) solids.push(o); });
    const first = ray.intersectObjects(solids.filter((o) => o.visible && o.parent.visible), false)[0];
    return !first || first.distance > cat.distance;
  }


  /** Light one cell ({ wall, cell }, zero-based) and glide the camera to it. Display only. Noa points from outside the closet. */
  spotlight(target) {
    this._endAssembly("skip");
    this.halt();
    this.handWand?.clear();
    this.exitWalk();
    const shown = this.spot.show(target, this);
    this._moved();  // doors and walls stepped aside
    return shown;
  }

  clearSpotlight() { this.spot.clear(); this._moved(); }


  /** Keyboard alternative to dragging: rotate by angles (radians) around the target, and zoom by a factor. */
  nudge({ yaw = 0, pitch = 0, zoom = 1 } = {}) {
    this._releaseCamera();
    this._orbit(yaw, pitch, zoom);
  }

  /** The same turn and zoom as a smooth move (spoken commands and the magic show). */
  move({ yaw = 0, zoom = 1, ms = 700 } = {}) {
    this.exitWalk();  // turning and zooming are for the view from outside
    this._releaseCamera();
    if (REDUCED()) return this._orbit(yaw, 0, zoom);
    this.tween = { yaw, zoom, ms, start: performance.now(), done: 0 };
  }

  /** Stop a smooth move where it is. */
  halt() { this.tween = null; }

  _tween(now) {
    const t = this.tween, k = ease(clamp01((now - t.start) / t.ms));
    this._orbit(t.yaw * (k - t.done), 0, t.zoom ** (k - t.done));
    t.done = k;
    if (k === 1) this.tween = null;
  }

  _orbit(yaw, pitch, zoom) {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const s = new THREE.Spherical().setFromVector3(offset);
    s.theta += yaw;
    s.phi = THREE.MathUtils.clamp(s.phi + pitch, 0.15, this.controls.maxPolarAngle);
    s.radius = THREE.MathUtils.clamp(s.radius * zoom, 0.5, 40);
    this.camera.position.copy(this.controls.target).add(new THREE.Vector3().setFromSpherical(s));
    this.controls.update();
  }

  setMode(mode) { this.mode = mode; this._applyMode(); }

  /** Show a person of `cm` next to the closet and mark what is too high; null removes it. */
  setReach(reach) {
    const appears = !this.reach;
    this.reach = reach;
    this.liftTarget = reach?.stool ? STOOL_CM / 100 : 0;
    if (REDUCED() || appears) this.lift = this.liftTarget;
    this._buildReach();
  }

  /** Make room for the figure from the current angle; a running assembly steers the camera itself. */
  frame() {
    if (this.run) return;
    const { target, position } = this._fitPose(), dir = this.camera.position.clone().sub(this.controls.target).normalize();
    this.controls.target.copy(target);
    this.camera.position.copy(target).addScaledVector(dir, position.distanceTo(target));
    this.controls.update();
  }

  _buildReach() {
    if (this.reachView) {
      this._disposeTree(this.reachView.group);
      this.scene.remove(this.reachView.group);
      this.reachView = null;
    }
    if (!this.reach || !this.data) return;
    const { cm, stool } = this.reach, reach = reachOf(cm, stool);
    this.reachView = buildReach({ data: this.data, c: this.c, frames: this.frames, cm, reach, lift: this.liftTarget, items: tooHigh(this.data, this.c, reach) });
    this.reachView.body.position.y = this.lift;
    this.reachView.marks.visible = !this.run;
    this.scene.add(this.reachView.group);
  }

  setClothes(on) { this.clothesOn = on; this._applyClothes(); }

  /** The customer's clothes fly in from a suitcase in front of the wardrobe. They are already in place when motion is off. */
  packIn() {
    this._endFlight();
    this.clearSpotlight();
    if (this.walk || REDUCED() || !this.clothesOn || this.mode === "lines" || !this.packed.length) return;
    const { walls, depth } = this.data;
    this.flight = new Flight(this.root, this.packed, new THREE.Vector3(M(walls[0].width) / 2, 0.15, M(depth) + 0.75));
  }

  _endFlight() { this.flight?.end(); this.flight = null; }

  /** A copy of the physical parts only, for export and AR (task 2): no labels, clothes, cat or selection volumes. */
  exportModel() {
    const copy = (object) => {
      if (object.isMesh ? !object.userData.solid : !object.isGroup) return null;
      const result = object.clone(false);
      result.visible = true;
      if (object.isMesh) {
        result.material = object.material.clone();
        result.material.visible = true;
      }
      for (const child of object.children) {
        const part = copy(child);
        if (part) result.add(part);
      }
      return result;
    };
    return copy(this.root);
  }

  fit() {
    if (this.walk) return this._walkToStart();
    this._releaseCamera();
    this.spot.clear();
    this.handWand?.clear();
    const pose = this._fitPose();
    this.controls.target.copy(pose.target);
    this.camera.position.copy(pose.position);
    this.controls.update();
  }

  _fitPose() {
    this._endFlight();  // frame the wardrobe, not the suitcase in front of it
    const box = this._withoutCat(() => new THREE.Box3().setFromObject(this.root));
    if (this.reachView) box.union(new THREE.Box3().setFromObject(this.reachView.body));
    const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
    const r = Math.max(size.x, size.y, size.z);
    const walkin = this.data?.category === "walkin";
    // Distance that fits the largest side in the narrower field of view, plus margin for labels.
    const fov = THREE.MathUtils.degToRad(this.camera.fov) * Math.min(1, this.camera.aspect);
    const dist = (r / 2 / Math.tan(fov / 2)) * 1.9;
    const dir = new THREE.Vector3(walkin ? 0.45 : 0.2, 0.15, 1).normalize();
    return { target: center, position: center.clone().addScaledVector(dir, dist) };
  }

  // ---------- walking inside (task 19) ----------

  get walking() { return !!this.walk; }

  _floorPlan() { return floorPlan(this.data, this.c, this.doorsOpen === true); }

  /** False when two facing walls leave no room to stand between them. */
  canWalk() { return this.data?.category === "walkin" && floorPlan(this.data, this.c).fits; }

  /**
   * Go in at eye height. onLook(cell | null) is called when the visitor stops in front of another cell,
   * onExit(reason) once: "exit" when asked to, "update" when the design no longer has a room to stand in.
   */
  enterWalk({ onLook = () => {}, onExit = () => {} } = {}) {
    if (this.walk || !this.canWalk()) return false;
    this._endAssembly("skip");
    this.handWand?.clear();
    this.spot.clear();
    const { position, quaternion, fov } = this.camera;
    this.walk = { onLook, onExit, held: new Map(), owed: {}, goal: null, look: undefined, movedAt: performance.now(),
                  saved: { position: position.clone(), target: this.controls.target.clone(), fov } };
    this.walk.plan = this._floorPlan();
    this._walkToStart();
    // Fly in only when the straight way is open: the camera must not pass through a wall.
    const { at, plan } = this.walk;
    const open = Array.from({ length: 101 }, (_, i) => i / 100)
      .every((k) => clearance(plan, { x: THREE.MathUtils.lerp(position.x, at.x, k), z: THREE.MathUtils.lerp(position.z, at.z, k) }) > 0.05);
    if (!REDUCED() && open) {
      this.walk.fly = { start: performance.now(), position: position.clone(), quaternion: quaternion.clone(), fov };
    }
    this.controls.enabled = false;
    this._applyWalk();
    this._resize();
    return true;
  }

  exitWalk(reason = "exit") {
    const w = this.walk;
    if (!w) return;
    this.walk = null;
    this.camera.position.copy(w.saved.position);
    this.camera.fov = w.saved.fov;
    this.controls.target.copy(w.saved.target);
    this.controls.enabled = true;
    this.controls.update();
    this._applyWalk();
    this._resize();
    w.onExit(reason);
  }

  /** One step in a direction (a key of WALK); with `hold`, keep going until walkRelease. */
  walkPress(dir, hold = false) {
    const w = this.walk;
    if (!w || w.held.has(dir)) return;
    w.goal = null;
    w.owed[dir] = (w.owed[dir] || 0) + WALK[dir].step;  // quick presses add up, none is lost
    if (hold) w.held.set(dir, performance.now() + REPEAT_MS);
  }

  /** Stop one direction, or all of them. */
  walkRelease(dir) { if (dir) this.walk?.held.delete(dir); else this.walk?.held.clear(); }

  _walkToStart() { Object.assign(this.walk, { at: { ...this.walk.plan.start }, yaw: 0, pitch: -0.05, goal: null, owed: {}, movedAt: performance.now() }); }

  /** The design changed around the visitor. */
  _replanWalk(newRoom) {
    const w = this.walk;
    if (newRoom || !this.canWalk()) return this.exitWalk("update");
    this._settleWalk();
    w.look = undefined;  // the cells may have changed
  }

  _settleWalk() {
    const w = this.walk;
    w.plan = this._floorPlan();
    w.at = settle(w.plan, w.at);
    w.movedAt = performance.now();
  }

  /** The measurement lines float above the walls, so they are only for the view from outside. */
  _applyWalk() {
    const shown = !!this.walk && this.mode !== "lines", magic = shown && this.enchanted;
    if (magic && !this.hall) {  // drawn on the first visit only
      this.hall = buildHall();
      this.wand = buildWand();
      this.camera.add(this.wand.group);
      this.scene.add(this.hall.group, this.camera);
    }
    if (this.hall) {
      this.hall.group.visible = this.wand.group.visible = magic;
      this.hall.group.position.x = M(this.data.walls[0].width) / 2;
    }
    this.floor.visible = shown && !magic;
    this.root.children.forEach((o) => { if (!o.isGroup) o.visible = !this.walk; });
    if (this.reachView) this.reachView.group.visible = !this.walk;  // the apprentice waits outside
    this._applyLight();  // the hall brings its own candle light and sky
  }

  setEnchanted(on) { this.enchanted = on; this._applyWalk(); }

  _walkFrame(now, dt) {
    const w = this.walk, still = REDUCED(), before = [w.at.x, w.at.z, w.yaw, w.pitch].join();
    for (const [dir, { move = 0, yaw = 0, pitch = 0, step, speed }] of Object.entries(WALK)) {
      let owed = w.owed[dir] || 0;
      const held = w.held.has(dir);
      // With motion turned off a held button repeats whole steps instead of gliding.
      if (still && held && now >= w.held.get(dir)) { owed += step; w.held.set(dir, now + REPEAT_MS); }
      const by = still ? owed : held ? speed * dt : Math.min(owed, speed * dt);
      w.owed[dir] = Math.max(0, owed - by);
      if (!by) continue;
      w.yaw += yaw * by;
      w.pitch = THREE.MathUtils.clamp(w.pitch + pitch * by, -MAX_PITCH, MAX_PITCH);
      if (move) w.at = walk(w.plan, w.at, -Math.sin(w.yaw) * move * by, -Math.cos(w.yaw) * move * by);
    }
    if (w.goal) {
      const dx = w.goal.x - w.at.x, dz = w.goal.z - w.at.z, left = Math.hypot(dx, dz);
      const k = still ? 1 : Math.min(1, (WALK.forward.speed * dt) / left), from = w.at;
      if (left > 0.02) w.at = walk(w.plan, from, dx * k, dz * k);
      if (left <= 0.02 || k === 1 || Math.hypot(w.at.x - from.x, w.at.z - from.z) < 1e-4) w.goal = null;
    }
    if (before !== [w.at.x, w.at.z, w.yaw, w.pitch].join()) w.movedAt = now;

    this.camera.position.set(w.at.x, Math.min(EYE, M(this.data.height) - 0.1), w.at.z);
    this.camera.quaternion.setFromEuler(new THREE.Euler(w.pitch, w.yaw, 0, "YXZ"));
    if (w.fly) {
      const k = ease(clamp01((now - w.fly.start) / WALK_IN_MS));
      this.camera.position.lerpVectors(w.fly.position, this.camera.position.clone(), k);
      this.camera.quaternion.slerpQuaternions(w.fly.quaternion, this.camera.quaternion.clone(), k);
      this.camera.fov = THREE.MathUtils.lerp(w.fly.fov, this._walkFov(), k);
      this.camera.updateProjectionMatrix();
      if (k === 1) w.fly = null;
      w.movedAt = now;
    }
    if (this.wand?.group.visible) {  // the wand of the walk (task 19), not the hand's (task 27)
      this.wand.place(this.camera);
      if (!still) { this.wand.twinkle(now); this.hall.float(now); }
    }
    if (now - w.movedAt > LOOK_MS) this._walkLook();
  }

  /** Tell the page which cell is straight ahead, once the visitor stands still. */
  _walkLook() {
    const w = this.walk;
    this.camera.updateMatrixWorld();
    const hit = new THREE.Raycaster();
    hit.setFromCamera(new THREE.Vector2(0, 0), this.camera);
    const cell = hit.intersectObjects(this.hits, false)[0]?.object.userData.cell || null, key = cell ? `${cell.wall}:${cell.cell}` : "";
    if (key === w.look) return;
    w.look = key;
    w.onLook(cell);
  }

  /** Wide enough to feel inside; in a tall narrow window, wider still, so both sides of the aisle stay in view. */
  _walkFov() {
    const wide = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(30)) / this.camera.aspect);
    return THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(wide), 60, 85);
  }

  // ---------- assembly animation ----------

  get assembling() { return !!this.run; }

  /**
   * Build the current wardrobe piece by piece: wall after wall, and in each wall body, dividers, shelves, drawers, doors.
   * onStage({ kind, wall }) is called when a stage starts, onEnd("done" | "skip" | "update") once. Ends with the doors open.
   * Returns the kinds that will be shown. With motion turned off, the stages simply appear and the camera does not sweep.
   */
  assemble({ onStage, onEnd }) {
    this._endAssembly("skip");
    this.spot.clear();
    this.handWand?.clear();
    this._endFlight();
    this.exitWalk();
    this.open = setAll(this.data, this.c, false);
    this._retarget();
    this._animateDoors(true);
    const order = ({ kind, wall }) => wall * PART_KINDS.length + PART_KINDS.indexOf(kind);
    const stages = [];
    [...this.parts].sort((a, b) => order(a) - order(b)).forEach((part) => {
      const last = stages.at(-1);
      if (last && last.kind === part.kind && last.wall === part.wall) last.parts.push(part);
      else stages.push({ kind: part.kind, wall: part.wall, parts: [part] });
    });
    const buildMs = ASSEMBLY.ms - (this.movers.some((m) => m.kind === "door") ? ASSEMBLY.doorsMs : 0), slot = buildMs / stages.length;
    const pieces = stages.flatMap((stage, si) => stage.parts.map(({ objs }, i) => {
      stage.at = si * slot;
      const skins = [];  // materials are shared between pieces, so each piece fades with its own copies
      objs.forEach((obj) => obj.traverse((mesh) => {
        if (!mesh.isMesh) return;
        const shared = mesh.material;
        mesh.material = shared.clone();
        mesh.material.transparent = true;
        skins.push({ mesh, shared });
      }));
      return { stage, skins, objs: objs.map((obj) => ({ obj, y: obj.position.y })), dur: slot * 0.6,
               delay: stage.at + (stage.parts.length > 1 ? i / (stage.parts.length - 1) : 0) * slot * 0.4 };
    }));
    this.marks.forEach((m) => { m.visible = false; });
    if (this.reachView) this.reachView.marks.visible = false;
    this.run = { stages, pieces, buildMs, onStage, onEnd, start: performance.now(), stage: null, still: REDUCED(),
                 camera: { from: { position: this.camera.position.clone(), target: this.controls.target.clone() }, to: this._fitPose() } };
    this._applyClothes();
    this._applyLight();
    this._assemblyFrame(this.run.start);
    return [...new Set(stages.map((s) => s.kind))];
  }

  skipAssembly() { this._endAssembly("skip"); }

  /** The customer moved the camera: stop steering it, keep assembling. */
  _releaseCamera() { if (this.run) this.run.camera = null; this.spot.release(); this.tween = null; this.handWand?.release(); }

  _assemblyFrame(now) {
    const run = this.run, t = Math.max(0, now - run.start);
    if (t >= ASSEMBLY.ms) return this._endAssembly("done");
    run.pieces.forEach(({ stage, objs, skins, delay, dur }) => {
      const p = run.still ? Number(t >= stage.at) : clamp01((t - delay) / dur);
      // Only the height moves: sliding doors change their own x when they open.
      objs.forEach(({ obj, y }) => { obj.visible = p > 0; obj.position.y = y + ASSEMBLY.drop * (1 - ease(p)); });
      skins.forEach(({ mesh }) => { mesh.material.opacity = clamp01(p * 3); });
    });
    if (run.camera) {
      const { from, to } = run.camera, k = run.still ? 1 : ease(clamp01(t / ASSEMBLY.cameraInMs));
      const angle = run.still ? 0 : ASSEMBLY.sweep * (1 - t / ASSEMBLY.ms);
      const position = to.position.clone().sub(to.target).applyAxisAngle(this.camera.up, angle).add(to.target);
      this.camera.position.lerpVectors(from.position, position, k);
      this.controls.target.lerpVectors(from.target, to.target, k);
    }
    this._moved();
    if (t >= run.buildMs && !run.opened) { run.opened = true; this.open = setAll(this.data, this.c, true); this._retarget(); }
    const stage = run.stages.findLast((s) => t >= s.at);
    if (stage !== run.stage) { run.stage = stage; run.onStage({ kind: stage.kind, wall: stage.wall }); }
  }

  /** Put every piece back exactly where it belongs, with the doors open. */
  _endAssembly(reason) {
    const run = this.run;
    if (!run) return;
    this.run = null;
    if (reason === "skip" && run.camera) {  // do not leave the camera in the middle of its sweep
      this.camera.position.copy(run.camera.to.position);
      this.controls.target.copy(run.camera.to.target);
    }
    run.pieces.forEach(({ objs, skins }) => {
      objs.forEach(({ obj, y }) => { obj.visible = true; obj.position.y = y; });
      skins.forEach(({ mesh, shared }) => { mesh.material.dispose(); mesh.material = shared; });
    });
    this.marks.forEach((m) => { m.visible = true; });
    if (this.reachView) this.reachView.marks.visible = true;
    this._applyClothes();
    this.open = setAll(this.data, this.c, true);
    this._retarget();
    this._animateDoors(true);
    run.onEnd(reason);
  }

  // Still image for sharing (TASKS #5): wood view from the user's current angle, re-framed to fit, on a clean
  // fixed light background whatever the device theme. Returns a 2D canvas with the 3D render and the dimension labels.
  snapshot(width, height, options) {
    this._endAssembly("skip");
    this._endFlight();
    this.exitWalk();
    this.spot.clear();
    const still = () => this._withoutCat(() => this._snapshot(width, height, options));
    if (!this.contents) return still();
    // What the customer owns is private: the picture shows the usual sample clothes.
    const [data, c, state] = this.last;
    const now = { ...state, mode: this.mode, clothes: this.clothesOn, doorsOpen: this.doorsOpen ?? true, hour: this.hourTarget, sky: this.skyOn };
    this.update(data, c, { ...now, contents: null });
    try { return still(); } finally { this.update(data, c, now); }
  }

  _snapshot(width, height, { background = "#faf8f5", ink = "#2f5d50" } = {}) {
    this._endAssembly("skip");  // a still shows the finished wardrobe
    this.handWand?.clear();  // without the golden frame, with every wall and door
    this.spot.clear();  // and no highlight, with every wall and door in place
    this.exitWalk();
    const r = this.renderer, prevHour = this.hour, prevSky = this.skyOn, prevSize = r.getSize(new THREE.Vector2()), prevRatio = r.getPixelRatio(), prevMode = this.mode;
    const hidden = [...(this.reachView ? [this.reachView.group] : []), this.grid, this.selFill, this.selMat, this.badMat, this.badLine, ...this._peerMarks];  // no partner's selection on the card
    const prevVisible = hidden.map((o) => o.visible), prevDim = this.dimMat.color.getHex();

    if (prevMode !== "wood") this.setMode("wood");
    hidden.forEach((o) => { o.visible = false; });
    this.hour = NOON;          // the card is always light
    this.skyOn = false;
    this._animateDoors(true);  // a still never catches doors mid-swing; also resets the lights, so set the colours after it
    this._drawersIn(true);     // the card shows the wardrobe itself: drawers in, no sparks
    this.scene.background = new THREE.Color(background);
    this.dimMat.color.set(ink);

    const cam = this.camera.clone();
    cam.aspect = width / height;
    // Tight fit from the user's current angle: every vertex and label in front of the camera, then zoom and
    // shift the lens so the projected drawing fills the frame and sits in its middle.
    this.root.updateMatrixWorld(true);
    const points = [];
    this.root.traverse((o) => {
      if (o.isCSS2DObject) points.push(o.getWorldPosition(new THREE.Vector3()));
      const pos = o.geometry?.attributes?.position;
      if (!pos || o.material === this.hitMat) return;
      for (let i = 0; i < pos.count; i++) points.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld));
    });
    const center = new THREE.Box3().setFromPoints(points).getCenter(new THREE.Vector3());
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    const ty = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2), tx = ty * cam.aspect;
    cam.position.copy(center).addScaledVector(dir, 1);
    cam.lookAt(center);
    cam.updateMatrixWorld();
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    const dist = points.reduce((max, p) => {  // not Math.max(...points): too many vertices for one call
      const rel = p.clone().sub(center);
      return Math.max(max, rel.dot(dir) + Math.max(Math.abs(rel.dot(right)) / tx, Math.abs(rel.dot(up)) / ty));
    }, 0);
    cam.position.copy(center).addScaledVector(dir, dist);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    const ndc = new THREE.Box3().setFromPoints(points.map((p) => p.clone().project(cam)));
    const half = ndc.getSize(new THREE.Vector3()).multiplyScalar(0.5), mid = ndc.getCenter(new THREE.Vector3());
    cam.zoom = Math.min(0.9 / half.x, 0.86 / half.y);  // margins leave room for the label pills
    cam.updateProjectionMatrix();
    cam.projectionMatrix.elements[8] += mid.x * cam.zoom;
    cam.projectionMatrix.elements[9] += mid.y * cam.zoom;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();

    const out = document.createElement("canvas");
    out.width = width;
    out.height = height;
    try {
      r.setPixelRatio(1);
      r.setSize(width, height, false);
      r.render(this.scene, cam);
      out.getContext("2d").drawImage(r.domElement, 0, 0);  // same task as render: no preserveDrawingBuffer needed
    } finally {
      r.setPixelRatio(prevRatio);
      r.setSize(prevSize.x, prevSize.y, false);
      hidden.forEach((o, i) => { o.visible = prevVisible[i]; });
      this.dimMat.color.setHex(prevDim);
      this._drawersIn(false);
      this.hour = prevHour;
      this.skyOn = prevSky;
      this.mode = prevMode;
      this._applyMode();  // restores the stage background and grid
    }
    this._drawLabels(out.getContext("2d"), cam, width, height, { background, ink });
    return out;
  }

  _drawLabels(g, cam, width, height, { background, ink }) {
    const s = Math.max(1, width / 800), v = new THREE.Vector3();
    g.font = `600 ${Math.round(14 * s)}px Heebo, sans-serif`;
    g.direction = "rtl";
    g.textAlign = "center";
    g.textBaseline = "middle";
    this.root.traverse((o) => {
      if (!o.isCSS2DObject || o.userData.badge) return;  // friends' reactions stay out of the saved image
      o.getWorldPosition(v).project(cam);
      if (v.z > 1) return;
      const x = ((v.x + 1) / 2) * width, y = ((1 - v.y) / 2) * height, text = o.element.textContent;
      const w = g.measureText(text).width + 14 * s, h = 22 * s;
      g.fillStyle = background;
      g.beginPath();
      g.roundRect(x - w / 2, y - h / 2, w, h, h / 2);
      g.fill();
      g.fillStyle = ink;
      g.fillText(text, x, y + s);
    });
  }

  // ---------- building ----------

  _box(w, h, d, material, x, y, z, parent, solid = true) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(x, y, z);
    mesh.userData.solid = solid;
    parent.add(mesh);
    return mesh;
  }

  _wall(data, wall, wi, c, mat, selected, badCells) {
    const g = new THREE.Group();
    const W = M(wall.width), H = M(data.height), D = M(data.depth), p = M(c.panel);
    const W0 = M(data.walls[0].width);
    if (wi === 1) { g.rotation.y = Math.PI / 2; g.position.set(0, 0, D + W); }
    if (wi === 2) { g.rotation.y = -Math.PI / 2; g.position.set(W0, 0, D); }

    const part = (kind, ...objs) => this.parts.push({ kind, wall: wi, objs });
    part("body", this._box(W, H, 0.006, mat.dark, W / 2, H / 2, 0.003, g));
    part("body", this._box(p, H, D, mat.body, p / 2, H / 2, D / 2, g));
    part("body", this._box(p, H, D, mat.body, W - p / 2, H / 2, D / 2, g));
    part("body", this._box(W, p, D, mat.body, W / 2, p / 2, D / 2, g));
    part("body", this._box(W, p, D, mat.body, W / 2, H - p / 2, D / 2, g));

    const lit = { back: new Quads(), body: new Quads(), led: new Quads() };
    const cw = M(cellWidth(wall)), n = wall.cells.length;
    wall.cells.forEach((cell, ci) => {
      const x0 = ci * cw + (ci === 0 ? p : p / 2), x1 = (ci + 1) * cw - (ci === n - 1 ? p : p / 2);
      const iw = x1 - x0, cx = (x0 + x1) / 2, top = H - p;
      const at = cellHeights(cell, data.height, c);
      if (ci) part("dividers", this._box(p, H - 2 * p, D - 0.006, mat.body, ci * cw, H / 2, D / 2 + 0.003, g));
      let y = p;
      for (let d = 0; d < cell.drawers; d++) {
        const dh = M(c.drawer_height);
        part("drawers", this._drawer({ wall: wi, cell: ci, index: d }, { iw, dh, D, p, cx, y, mat, pull: M(pullOut(data.depth)) }, g));
        y += dh;
      }
      let floor = y;
      const shelfTop = M(at.shelfTop);
      const floors = cell.drawers || (hasRail(cell) && !cell.shelves) ? [] : [y];  // surfaces towels may sit on
      for (let s = 1; s <= cell.shelves; s++) {
        const sy = M(at.shelves[s - 1]);
        part("shelves", this._box(iw, p, D - 0.04, mat.body, cx, sy, D / 2, g));
        floors.push(sy + p / 2);
        this._light(lit, x0, x1, floor, sy - p / 2, D, floor > y || !cell.drawers);
        floor = sy + p / 2;
      }
      this._light(lit, x0, x1, floor, top, D, floor > y || !cell.drawers);
      // Nobody would ever see the cat behind the corner of a walk-in closet, or behind a sliding door that stays where it is.
      const panels = data.doors === "sliding" ? doorCount(wall, data.doors, c) : 0, strip = W / panels;
      const clears = panels ? Array.from({ length: panels >> 1 }, (_, i) => [(2 * i + 1) * strip + 0.015, (2 * i + 2) * strip - 0.015])
        : [wi ? [0, W] : [data.walls.length > 1 ? D : 0, data.walls.length > 2 ? W - D : W]];
      const got = this.contents?.cells.find((x) => x.wall === wi && x.cell === ci), packed = got && Object.keys(got.items).length > 0;
      if (!packed) floors.forEach((fy, k) => {  // the cat does not lie in the customer's things
        const above = k + 1 < floors.length ? floors[k + 1] - p : hasRail(cell) ? shelfTop : top;
        clears.forEach((clear) => this.shelves.push({ wall: wi, cell: ci, shelf: k, x0, x1, gap: above - fy, depth: D - 0.026, clear, g, y: fy, z: D / 2 - 0.007 }));
      });
      if (this.contents) {
        if (packed) {
          const grp = buildContents(got, this.contents.sizes, { iw, cx, D, floors: floors.length ? floors : [y], railY: M(at.rail ?? at.top) });
          g.add(grp);
          this.packed.push(grp);
        }
      } else this._clothes(g, cell, iw, cx, D, floors, hasRail(cell) ? shelfTop : top, M(at.rail ?? at.top), cell.shelves ? shelfTop + p / 2 : y);
      if (hasRail(cell)) {
        const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, iw, 16), this.metal);
        rail.rotation.z = Math.PI / 2;
        rail.position.set(cx, M(at.rail), D / 2);
        rail.userData.solid = true;
        g.add(rail);
        part("shelves", rail);
      }
      const bad = badCells.some((b) => b[0] === wi && b[1] === ci);
      const isSel = selected && selected.wall === wi && selected.cell === ci;
      const hit = this._box(iw, H - 2 * p, D, bad ? this.badMat : isSel ? this.selFill : this.hitMat, cx, H / 2, D / 2, g, false);
      hit.userData.cell = { wall: wi, cell: ci };
      hit.userData.front = { g, x: cx, y: H * 0.72, z: D + 0.04 };
      this.hits.push(hit);
      if (bad || isSel) this.marks.push(hit);
      if (bad || (selected && selected.wall === wi && selected.cell === ci)) {
        const outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(iw - 0.01, H - 2 * p - 0.01, D)), bad ? this.badLine : this.selMat);
        outline.position.copy(hit.position);
        outline.userData.always = true;
        g.add(outline);
        this.marks.push(outline);
      }
      hit.userData.frame = { g, w: iw, h: H - 2 * p, x: cx, y: H / 2, D };
    });
    g.add(lit.back.mesh(mat.glowDark), lit.body.mesh(mat.glowBody), lit.led.mesh(this.ledMat));
    this._doors(data, wall, wi, c, mat, g, W, H, D, p);
    return g;
  }

  /** Designing together: only the highlights change, so a running assembly and the panel are left alone. */
  setPeers(peers) {
    this.peers = peers;
    this._peerMarks.forEach((m) => { m.removeFromParent(); m.geometry.dispose(); m.material.dispose(); });
    this.marks = this.marks.filter((m) => !this._peerMarks.includes(m));
    this._peerMarks = [];
    this._drawPeers();
  }

  _drawPeers() {
    const drawn = {};
    this.peers.forEach((s) => {
      const hit = (this.hits || []).find((h) => h.userData.cell.wall === s.wall && h.userData.cell.cell === s.cell);
      if (!hit) return;
      const { g, w, h, x, y, D } = hit.userData.frame;
      const inset = 0.05 + 0.04 * (drawn[`${s.wall}:${s.cell}`] = (drawn[`${s.wall}:${s.cell}`] ?? -1) + 1);
      this._peerMark(g, s, w - inset, h - inset, x, y, D);
    });
  }

  /** Another participant's cell: a frame in their wand colour, just in front, with optional still sparkles. */
  _peerMark(g, { color, sparkles }, w, h, x, y, D) {
    const frame = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(w, h)), new THREE.LineBasicMaterial({ color }));
    frame.position.set(x, y, D + 0.03);
    frame.userData.always = true;
    const fill = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.2, depthWrite: false }));
    fill.position.copy(frame.position);
    const marks = [frame, fill];
    if (sparkles) {
      const points = Array.from({ length: 36 }, (_, i) => {
        const t = (i / 36) * 2 * (w + h), jitter = (((i * 7) % 5) - 2) * 0.008;
        const [px, py] = t < w ? [t - w / 2, h / 2] : t < w + h ? [w / 2, h / 2 - (t - w)]
          : t < 2 * w + h ? [w / 2 - (t - w - h), -h / 2] : [-w / 2, -h / 2 + (t - 2 * w - h)];
        return new THREE.Vector3(px + jitter, py - jitter, jitter);
      });
      const stars = new THREE.Points(new THREE.BufferGeometry().setFromPoints(points), new THREE.PointsMaterial({ color, size: 0.065 }));
      stars.position.copy(frame.position);
      marks.push(stars);
    }
    marks.forEach((m) => {
      m.visible = !this.assembling;
      g.add(m);
      this.marks.push(m);
      this._peerMarks.push(m);
    });
  }

  // Sample clothes (task 3): shirts on the rail, folded towels on the shelves. Display only,
  // never solid (no edges in line mode) and never in this.hits, so a click still selects the cell.
  _clothes(g, cell, iw, cx, D, floors, ceiling, railY, hangBottom) {
    const grp = new THREE.Group();
    grp.userData.clothes = true;
    const add = (geo, m, x, y, z) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); grp.add(o); return o; };
    const len = hasRail(cell) ? shirtLength(railY - hangBottom) : 0;
    if (len) {
      const w = Math.min(0.42, D - 0.08);
      shirtXs(iw).forEach((x, i) => {
        const sx = cx + x;
        add(new THREE.BoxGeometry(0.004, 0.035, 0.004), this.hanger, sx, railY + 0.005, D / 2);
        add(new THREE.BoxGeometry(0.008, 0.012, w * 0.92), this.hanger, sx, railY - 0.03, D / 2);
        // Four-sided frustum = low-poly shirt: wide at the shoulders, a little narrower at the hem.
        const shirt = new THREE.CylinderGeometry(1, 0.85, len, 4, 1).rotateY(Math.PI / 4).scale(0.014 / 0.707, 1, (w / 2) / 0.707);
        add(shirt, this.cloth[i % this.cloth.length], sx, railY - 0.036 - len / 2, D / 2);
      });
    }
    floors.forEach((fy, k) => {
      const above = floors[k + 1] ?? ceiling;
      const { xs, layers } = towelStacks(iw, above - fy);
      const d = Math.min(0.25, D - 0.08);
      xs.forEach((x, j) => {
        for (let l = 0; l < layers; l++) {
          const mesh = add(new THREE.BoxGeometry(TOWEL_W, TOWEL_H, d), this.cloth[(j + l + k) % this.cloth.length], cx + x, fy + TOWEL_H * (l + 0.5) + 0.002 * l, D / 2);
          this.towels.push({ mesh, g, y: fy, x: cx + x });
        }
      });
    });
    if (grp.children.length) g.add(grp);
  }

  _applyClothes() {
    const show = this.clothesOn && this.mode !== "lines" && !this.run;  // no clothes hanging in the air while assembling
    this.root.traverse((o) => { if (o.userData.clothes) o.visible = show; });
    this._moved();
  }

  /** One compartment (x0..x1, y0..y1): a strip under its ceiling and the light it throws on the wood around it. */
  _light(lit, x0, x1, y0, y1, D, hasFloor) {
    const e = 0.002, h = y1 - y0, back = 0.006 + e, front = D - 0.02;
    const L = x0 + e, R = x1 - e;
    lit.led.add([[L, y1 - 0.008, LED_Z], [R, y1 - 0.008, LED_Z], [R, y1, LED_Z], [L, y1, LED_Z]]);
    lit.led.add([[L, y1 - 0.008, LED_Z], [R, y1 - 0.008, LED_Z], [R, y1 - 0.008, LED_Z + 0.012], [L, y1 - 0.008, LED_Z + 0.012]]);
    lit.back.add([[L, y0, back], [R, y0, back], [R, y1, back], [L, y1, back]], [[LED_Z, h], [LED_Z, h], [LED_Z, 0], [LED_Z, 0]]);
    const far = front - LED_Z;
    for (const x of [L, R]) {
      lit.body.add([[x, y0, back], [x, y0, front], [x, y1, front], [x, y1, back]], [[0, h], [far, h], [far, 0], [0, 0]]);
    }
    if (hasFloor) {
      lit.body.add([[L, y0 + e, back], [R, y0 + e, back], [R, y0 + e, front], [L, y0 + e, front]], [[0, h], [0, h], [far, h], [far, h]]);
    }
  }

  /** One drawer: its front and handle, and the box behind them, which is only there while the drawer is out. */
  _drawer(at, { iw, dh, D, p, cx, y, mat, pull }, g) {
    const drawer = new THREE.Group(), box = new THREE.Group(), key = drawerKey(at.wall, at.cell, at.index);
    drawer.userData.touch = { kind: "drawer", ...at };
    drawer.position.x = cx;
    this._box(iw - 0.004, dh - 0.006, p, mat.body, 0, y + dh / 2, D - p / 2 - 0.02, drawer);
    this._box(iw * 0.3, 0.012, 0.012, this.black, 0, y + dh * 0.75, D - 0.02 + 0.004, drawer);
    const w = iw - 0.03, t = 0.012, back = 0.04, len = D - 0.02 - p - back, mid = back + len / 2, h = dh * 0.68, low = y + 0.012;
    this._box(w, t, len, mat.dark, 0, low + t / 2, mid, box);
    [-1, 1].forEach((side) => this._box(t, h, len, mat.body, (side * (w - t)) / 2, low + h / 2, mid, box));
    this._box(w - 2 * t, h, t, mat.body, 0, low + h / 2, back + t / 2, box);
    let whisper = null;
    if (key === this.whisperKey) {
      whisper = buildWhisper(w - 2 * t, len - t);
      whisper.group.position.set(0, low + t, mid);
      whisper.group.userData.magic = true;
      box.add(whisper.group);
    } else {  // folded things, hidden together with the other clothes
      const pile = new THREE.Group(), n = Math.max(1, Math.floor(w / 0.28)), step = (w - 2 * t) / n;
      pile.userData.clothes = true;
      for (let i = 0; i < n * 2; i++) {
        const high = Math.min(h * 0.75, 0.05 + ((at.index + i) % 3) * 0.025);
        const cloth = new THREE.Mesh(new THREE.BoxGeometry(step - 0.03, high, len / 2 - 0.05), this.cloth[(at.index + at.cell + i) % this.cloth.length]);
        cloth.position.set(-w / 2 + t + step * ((i % n) + 0.5), low + t + high / 2, mid + (i < n ? -1 : 1) * (len / 4));
        pile.add(cloth);
      }
      box.add(pile);
    }
    drawer.add(box);
    g.add(drawer);
    const apply = (v) => { drawer.position.z = pull * v; box.visible = v > 0.001; whisper?.pose(v, 0); };
    this.movers.push({ key, wall: at.wall, kind: "drawer", size: iw * dh, obj: drawer.children[0], apply, whisper });
    return drawer;
  }

  _doors(data, wall, wi, c, mat, g, W, H, D, p) {
    const count = doorCount(wall, data.doors, c);
    if (!count) return;
    const mirrorAt = data.mirror && wi === 0 ? Math.floor(count / 2) : -1;
    const addHandle = (door, x) => {
      if (data.handle === "bar") this._box(0.014, 0.32, 0.02, this.black, x, 0, p / 2 + 0.012, door);
      if (data.handle === "knob") {
        const k = new THREE.Mesh(new THREE.SphereGeometry(0.016, 16, 12), this.brass);
        k.position.set(x, 0, p / 2 + 0.016);
        k.userData.solid = true;
        door.add(k);
      }
    };
    if (data.doors === "hinged") {
      const cw = W / count;
      for (let i = 0; i < count; i++) {
        const leftHinge = i % 2 === 0;
        // A door hinged between two cells stops at a right angle: further on it would stand in the way of its neighbour's drawers.
        const swing = THREE.MathUtils.degToRad(i === 0 || (i === count - 1 && !leftHinge) ? 100 : 90);
        const pivot = new THREE.Group();
        pivot.position.set(leftHinge ? i * cw : (i + 1) * cw, H / 2, D + p / 2);
        const door = this._box(cw - 0.003, H - 0.004, p, i === mirrorAt ? this.mirror : mat.body, (leftHinge ? 1 : -1) * cw / 2, 0, 0, pivot);
        door.userData.door = true;
        addHandle(door, (leftHinge ? 1 : -1) * (cw / 2 - 0.05));
        pivot.userData.touch = { kind: "door", wall: wi, index: i };
        g.add(pivot);
        this.parts.push({ kind: "doors", wall: wi, objs: [pivot] });
        this.movers.push({ key: doorKey(wi, i), wall: wi, index: i, kind: "door", size: cw * H, obj: door,
                           apply: (t) => { pivot.rotation.y = (leftHinge ? -1 : 1) * t * swing; } });
      }
    } else {
      const pw = W / count + 0.02;
      for (let i = 0; i < count; i++) {
        const front = i % 2 === 1, baseX = Math.min(Math.max(pw / 2, (i + 0.5) * (W / count)), W - pw / 2);
        const door = this._box(pw, H - 0.004, p, i === mirrorAt ? this.mirror : mat.body, baseX, H / 2, D + p * (front ? 1.7 : 0.5), g);
        door.userData.door = true;
        this.parts.push({ kind: "doors", wall: wi, objs: [door] });
        addHandle(door, (i % 2 ? -1 : 1) * (pw / 2 - 0.04));
        door.userData.touch = { kind: "door", wall: wi, index: i };
        this.movers.push({ key: doorKey(wi, i), wall: wi, index: i, kind: "door", size: pw * H, obj: door,
                           apply: (slots) => { door.position.x = baseX + slots * (W / count); } });
      }
    }
  }

  _label(text, pos) {
    const el = document.createElement("div");
    el.textContent = text;
    Object.assign(el.style, { color: css("--grt"), font: "600 14px Heebo, sans-serif", background: css("--bg"), padding: "1px 6px", borderRadius: "10px",
      left: "0", top: "0", whiteSpace: "nowrap" });  // explicit left: in RTL the static position is the right edge
    const obj = new CSS2DObject(el);
    obj.position.copy(pos);
    obj.userData.always = true;
    this.root.add(obj);
  }

  _line(a, b) {
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), this.dimMat);
    line.userData.always = true;
    this.root.add(line);
  }

  _dims(data) {
    const W = M(data.walls[0].width), H = M(data.height), D = M(data.depth), V = THREE.Vector3;
    this._line(new V(0, H + 0.08, D), new V(W, H + 0.08, D));
    this._label(`${data.walls[0].width / 10} ${HE.apprentice2}`, new V(W / 2, H + 0.13, D));
    this._line(new V(W + 0.08, 0, D), new V(W + 0.08, H, D));
    this._label(`${data.height / 10} ${HE.apprentice2}`, new V(W + 0.12, H / 2, D));
    this._line(new V(-0.06, 0.01, 0), new V(-0.06, 0.01, D));
    this._label(`${HE.panel12} ${data.depth / 10}`, new V(-0.1, 0.05, D / 2));
    data.walls.slice(1).forEach((w, i) => {
      const x = i === 0 ? D + 0.05 : W - D - 0.05;
      this._label(`${HE.chat26} ${i + 2}: ${w.width / 10} ${HE.apprentice2}`, new V(x, H + 0.13, D + M(w.width) / 2));
    });
  }

  _applyMode() {
    const lines = this.mode === "lines";
    this.dayStage = new THREE.Color(css(lines ? "--bg" : "--stage"));
    this.grid.visible = lines;
    this.root.traverse((o) => {
      if (o.userData.edges) o.visible = lines;
      if (!o.isMesh || !o.userData.solid) return;
      o.material.visible = !lines || o.material === this.hitMat;
      if (lines && !o.userData.hasEdges) {
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(o.geometry), o.userData.door ? this.dashMat : this.lineMat);
        if (o.userData.door) edges.computeLineDistances();
        edges.userData.edges = true;
        o.add(edges);
        o.userData.hasEdges = true;
      }
    });
    // Shared materials: restore visibility for the wood view.
    if (!lines) Object.values(this.materials).forEach((m) => { m.body.visible = m.dark.visible = true; });
    [this.metal, this.black, this.brass, this.mirror].forEach((m) => { m.visible = !lines; });
    this.root.traverse((o) => { if (o.userData.magic) o.visible = !lines; });
    this._applyClothes();
    this._applyLight();
    this._applyWalk();
  }

  /** Light the room for the current hour; at night the strips fade in with the doors (always on when there are none). */
  _applyLight() {
    const lines = this.mode === "lines", hour = lines ? NOON : this.hour;  // the line drawing has no lighting
    const light = lightAt(hour), night = light.night;
    const doors = this.movers.filter((m) => m.kind === "door").map((m) => Math.abs(this.motion.get(m.key)?.value ?? 0));
    const open = doors.length ? THREE.MathUtils.smoothstep(Math.min(1, Math.max(...doors)), 0.1, 1) : 1;  // closed doors hide what is behind them
    const tint = rgb(light.tintColor).multiplyScalar(this.dayStage.getHSL({}).l < 0.3 ? 0.16 : 1);  // the dark theme keeps a dark stage
    this.scene.background = this.dayStage.clone().lerp(tint, light.tint).lerp(new THREE.Color(NIGHT.stage), night);
    const magic = !!this.walk && this.enchanted && !lines;  // inside the enchanted hall
    this.hemi.color.copy(magic ? new THREE.Color(0xffe6c4) : rgb(light.roomColor));  // candle light in the hall
    this.hemi.intensity = light.room;
    this.sun.color.copy(rgb(light.sunColor));
    this.sun.intensity = light.sun;
    this.sun.position.fromArray(light.direction).multiplyScalar(SUN_AWAY).add(this.sun.target.position);
    this.sun.castShadow = light.shadow > 0;
    this.sun.shadow.intensity = light.shadow;
    this.ground.visible = light.shadow > 0;
    this.sky.group.visible = this.skyOn && !lines && !magic;
    this.sky.show(hour, night);
    this._moved();
    // Measurement lines and the selected cell keep their contrast on the dark background.
    this.dimMat.color.set(css("--grt")).lerp(new THREE.Color(NIGHT.line), night);
    [this.selMat, this.selFill].forEach((m) => m.color.set(css("--gr")).lerp(new THREE.Color(NIGHT.line), night));
    this.mirror.envMapIntensity = THREE.MathUtils.lerp(1, 0.2, night);  // the room it reflects is dark too
    const glow = this.run ? 0 : night * open;  // no light in the air while assembling
    [this.ledMat, ...Object.values(this.materials).flatMap((m) => [m.glowBody, m.glowDark])].forEach((m) => {
      m.opacity = glow;
      m.visible = glow > 0;
    });
  }

  /** Free a group that owns its materials and textures (the closet itself shares them). */
  _disposeTree(group) {
    group.traverse((o) => {
      o.geometry?.dispose();
      o.material?.map?.dispose();
      o.material?.dispose();
      if (o.isCSS2DObject) o.element.remove();
    });
  }

  _dispose() {
    this.movers.forEach((m) => m.whisper?.dispose());
    this.cat?.group.removeFromParent();
    this.root.traverse((o) => {
      o.geometry?.dispose();
      if (o.isCSS2DObject) o.element.remove();
    });
    this.root.clear();
  }

  // ---------- interaction / loop ----------

  /** Small labels on cells: [{ wall, cell, text, pop }]. Kept across rebuilds of the model. */
  setBadges(badges) {
    this.badges = badges;
    (this._badgeObjects || []).forEach((o) => { o.removeFromParent(); o.element.remove(); });
    this._badgeObjects = [];
    this._drawBadges();
  }

  _drawBadges() {
    (this.badges || []).forEach(({ wall, cell, text, pop, old }) => {
      const hit = (this.hits || []).find((h) => h.userData.cell.wall === wall && h.userData.cell.cell === cell);
      if (!hit) return;
      const el = document.createElement("div");
      el.className = "cell-badge";
      const chip = el.appendChild(document.createElement("span"));  // the renderer owns the outer transform
      chip.className = [pop && "pop", old && "old"].filter(Boolean).join(" ");
      chip.textContent = text;
      const obj = new CSS2DObject(el);
      const { g, x, y, z } = hit.userData.front;
      obj.position.set(x, y, z);
      obj.userData.badge = obj.userData.always = true;
      g.add(obj);
      this._badgeObjects.push(obj);
    });
  }

  /** The cell under a point of the view (0..1 from the top left), or null. Used by the wand (task 27). */
  pick(x, y) {
    if (this.walk) return null;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(x * 2 - 1, 1 - y * 2), this.camera);
    return ray.intersectObjects((this.hits || []).filter((h) => h.parent.visible), false)[0]?.object.userData.cell ?? null;
  }

  _bindPointer() {
    const el = this.renderer.domElement, ray = new THREE.Raycaster(), v = new THREE.Vector2();
    let down = null, hover = 0, drag = null;  // drag: the pointer that turns the head while walking inside
    const aim = (e) => {
      const r = el.getBoundingClientRect();
      v.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(v, this.camera);
    };
    el.addEventListener("pointerdown", (e) => {
      down = [e.clientX, e.clientY];
      if (!this.walk || drag || e.button !== 0) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener("pointermove", (e) => {
      const w = this.walk;
      if (!w || drag?.id !== e.pointerId) return;
      if (!e.buttons) { drag = null; return; }  // the release was lost, for example to a menu
      const perPixel = THREE.MathUtils.degToRad(this.camera.fov) / el.clientHeight;  // the point under the finger stays under it
      w.yaw += (e.clientX - drag.x) * perPixel;
      w.pitch = THREE.MathUtils.clamp(w.pitch + (e.clientY - drag.y) * perPixel, -MAX_PITCH, MAX_PITCH);
      w.movedAt = performance.now();
      drag.x = e.clientX;
      drag.y = e.clientY;
    });
    ["pointerup", "pointercancel", "lostpointercapture"].forEach((type) => el.addEventListener(type, (e) => { if (drag?.id === e.pointerId) drag = null; }));
    el.addEventListener("wheel", (e) => {
      if (!this.walk || !e.deltaY) return;
      e.preventDefault();
      const dir = e.deltaY < 0 ? "forward" : "back", w = this.walk;
      w.goal = null;
      w.owed[dir] = Math.min(1, (w.owed[dir] || 0) + Math.min(0.3, Math.abs(e.deltaY) / 300));
    }, { passive: false });
    el.addEventListener("pointerup", (e) => {
      const from = down;
      down = null;
      if (!from || e.button !== 0 || Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 5) return;
      aim(e);
      if (this._catAt(ray)) {
        this.petCat();
        return this.onCellClick({ wall: this.catSpot.wall, cell: this.catSpot.cell });
      }
      // Inside the closet a click walks or picks a cell; doors and drawers stay as they are (see _partAt).
      const hit = ray.intersectObjects([...(this.hits || []).filter((h) => h.parent.visible),  // not a wall hidden while Noa points
        ...(this.walk ? [this.floor] : [])], false)[0], met = this._partAt(ray);
      if (hit?.object === this.floor) { this.walk.goal = { x: hit.point.x, z: hit.point.z }; return; }
      if (met) this.touch(met.part, met.point);
      // A drawer or a hinged door belongs to its own cell; everything else selects the cell under the pointer, as before.
      const own = met && (met.part.kind === "drawer" ? met.part.cell : this.data.doors === "hinged" ? met.part.index : null);
      const cell = own != null ? { wall: met.part.wall, cell: own } : hit?.object.userData.cell;
      if (cell) this.onCellClick(cell);
    });
    el.addEventListener("pointermove", (e) => {
      if (!this.onTouch || e.pointerType !== "mouse" || e.buttons || hover) return;
      hover = requestAnimationFrame(() => { hover = 0; aim(e); el.style.cursor = this._partAt(ray) ? "pointer" : ""; });
    });
  }

  /** The door or drawer that a ray meets first, if nothing solid is in front of it. */
  _partAt(ray) {
    if (!this.onTouch || this.run || this.walk) return null;
    const shown = (o) => { for (let k = o; k; k = k.parent) if (!k.visible) return false; return true; };
    const met = ray.intersectObjects(this.solids || [], false).find((h) => shown(h.object));
    for (let o = met?.object; o; o = o.parent) if (o.userData.touch) return { part: o.userData.touch, point: met.point };
    return null;
  }

  /** Put every door and drawer where its animation is now; `instant` finishes the animations first. */
  _animateDoors(instant) {
    if (instant || REDUCED()) this.motion.forEach((s) => { s.value = s.to; s.k = 1; });
    this.movers.forEach((m) => m.apply(this.motion.get(m.key).value));
    this._applyLight();
  }

  /** For the still image only: every drawer in and no sparks, without forgetting which ones are open. */
  _drawersIn(on) {
    this.sparks.group.visible = !on;
    this.movers.forEach((m) => { if (m.kind === "drawer") m.apply(on ? 0 : this.motion.get(m.key).value); });
  }

  _resize() {
    const { clientWidth: w, clientHeight: h } = this.container;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.labels.setSize(w, h);
    this.camera.aspect = w / h;
    if (this.walk && !this.walk.fly) this.camera.fov = this._walkFov();
    this.camera.updateProjectionMatrix();
  }

  _loop() {
    let last = performance.now();
    const tick = (now) => {
      const dt = (now - last) / 1000;
      last = now;
      if (this.run) this._assemblyFrame(now);
      if (this.flight && !this.flight.step(Math.min(dt, 0.1))) this.flight = null;
      this._stepMotion(dt);
      this.sparks.step(dt);
      if (!REDUCED()) this.movers.forEach((m) => m.whisper?.pose(this.motion.get(m.key).value, now / 1000));
      if (this.hour !== this.hourTarget) {
        const step = REDUCED() ? 24 : dt * this.hourSpeed;
        this.hour = this.hourTarget > this.hour ? Math.min(this.hourTarget, this.hour + step) : Math.max(this.hourTarget, this.hour - step);
        this._applyLight();
      }
      if (this.lift !== this.liftTarget) {
        const step = REDUCED() ? 1 : dt * 0.6;
        this.lift = this.liftTarget > this.lift ? Math.min(this.liftTarget, this.lift + step) : Math.max(this.liftTarget, this.lift - step);
        if (this.reachView) this.reachView.body.position.y = this.lift;
      }
      if (this.catCell) this._stepCat(Math.min(dt, 0.1));
      this.spot.tick(now);
      if (this.tween) this._tween(now);
      if (this.sky.group.visible && !REDUCED()) this.sky.float(now);
      if (this.walk) this._walkFrame(now, Math.min(dt, 0.1)); else this.controls.update();
      this.renderer.render(this.scene, this.camera);
      this.labels.render(this.scene, this.camera);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
}

/** Task 34: the wardrobe as its cut boards, with one of them flashing in its place. Boards already assembled are solid,
 *  the rest are glass. A small scene of its own: none of the designer's tools belong on a workshop phone. */
export class PartsViewer {
  constructor(container, data, c, pieces, material) {
    this.container = container;
    this.data = data;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });  // throws where there is no WebGL
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.domElement.setAttribute("aria-hidden", "true");
    container.append(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.05, 100);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7a66, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(1, 3, 5);
    this.scene.add(sun);

    const wood = new THREE.MeshStandardMaterial({ map: woodTexture(material.color, material.edge), roughness: 0.75 });
    const glass = new THREE.MeshBasicMaterial({ color: css("--grt"), transparent: true, opacity: 0.05, depthWrite: false });
    const edge = new THREE.LineBasicMaterial({ color: css("--grt"), transparent: true, opacity: 0.45 });
    const doorEdge = new THREE.LineBasicMaterial({ color: css("--grt"), transparent: true, opacity: 0.15 });
    // Drawn over the glass and over the other boards, so a thin or hidden board is still found at a glance.
    this.glow = new THREE.MeshBasicMaterial({ color: 0xff7a00, transparent: true, depthTest: false, depthWrite: false });
    const lit = new THREE.LineBasicMaterial({ color: 0x8a3500, transparent: true, depthTest: false });
    this.looks = { wood, glass, edge, doorEdge, lit };

    const walls = data.walls.map((wall, wi) => {  // the same placing as Viewer._wall
      const g = new THREE.Group(), W = M(wall.width), D = M(data.depth);
      if (wi === 1) { g.rotation.y = Math.PI / 2; g.position.set(0, 0, D + W); }
      if (wi === 2) { g.rotation.y = -Math.PI / 2; g.position.set(M(data.walls[0].width), 0, D); }
      this.scene.add(g);
      return g;
    });
    this.meshes = new Map(pieces.map((p) => {
      const { at, size } = partBox(data, c, p);
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size.map(M)), glass);
      mesh.position.set(...at.map(M));
      const lines = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), p.kind === "door" ? doorEdge : edge);
      mesh.add(lines);
      walls[p.wall].add(mesh);
      return [p.code, { mesh, lines, piece: p }];
    }));
    this.assembled = new Set();
    this.still = REDUCED();
    new ResizeObserver(() => this._resize()).observe(container);
    this._resize();
    const tick = (now) => {
      if (!container.isConnected) return this.renderer.dispose();
      this.still = REDUCED();  // "stop animations" can be switched on while the page is open
      // About one slow pulse a second, well under the three flashes a second of WCAG 2.3.1.
      this.glow.opacity = this.still ? 0.95 : 0.78 + 0.2 * Math.sin(now / 1000 * Math.PI * 2);
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
      this.onFrame?.();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /** Light up one board. A drawer's boards slide out together so that the box can be seen. */
  show(code, assembled = this.assembled) {
    this.assembled = assembled;
    const target = this.meshes.get(code).piece;
    for (const [key, { mesh, lines, piece }] of this.meshes) {
      const drawer = isDrawerPart(target) && isDrawerPart(piece) && piece.wall === target.wall && piece.cell === target.cell && piece.index === target.index;
      mesh.position.z = mesh.userData.z ??= mesh.position.z;
      if (drawer) mesh.position.z += M(this.data.depth) * 0.9;
      const hiddenDoor = piece.kind === "door" && target.kind !== "door";  // an inside board: the doors are "open"
      mesh.material = key === code ? this.glow : !hiddenDoor && (assembled.has(key) || drawer) ? this.looks.wood : this.looks.glass;
      lines.visible = !hiddenDoor;
      lines.material = key === code ? this.looks.lit : piece.kind === "door" ? this.looks.doorEdge : this.looks.edge;
      mesh.renderOrder = lines.renderOrder = key === code ? 2 : 0;
    }
    this._frame(code);
  }

  /** Turn around the wardrobe, for those who do not drag. */
  turn(angle) {
    const offset = this.camera.position.clone().sub(this.controls.target).applyAxisAngle(new THREE.Vector3(0, 1, 0), angle);
    this.camera.position.copy(this.controls.target).add(offset);
    this.controls.update();
  }

  /** Where the lit board is on the screen, in pixels from the top left of the container. */
  spot() {
    const v = this.target.getWorldPosition(new THREE.Vector3()).project(this.camera);
    return { x: ((v.x + 1) / 2) * this.container.clientWidth, y: ((1 - v.y) / 2) * this.container.clientHeight };
  }

  _frame(code) {
    this.target = this.meshes.get(code).mesh;
    this.scene.updateMatrixWorld(true);
    const all = new THREE.Box3();
    for (const { mesh } of this.meshes.values()) all.expandByObject(mesh);
    const size = all.getSize(new THREE.Vector3()), centre = all.getCenter(new THREE.Vector3());
    const aim = centre.clone().lerp(this.target.getWorldPosition(new THREE.Vector3()), 0.35);
    const fov = THREE.MathUtils.degToRad(this.camera.fov) * Math.min(1, this.camera.aspect);
    const dist = (Math.max(size.x, size.y, size.z) / 2 / Math.tan(fov / 2)) * 1.4;
    const wall = this.meshes.get(code).piece.wall;
    const dir = new THREE.Vector3(...[[0.35, 0.25, 1], [1, 0.25, 0.45], [-1, 0.25, 0.45]][wall]).normalize();
    this.controls.target.copy(aim);
    this.camera.position.copy(aim).addScaledVector(dir, dist);
    this.controls.update();
  }

  _resize() {
    const { clientWidth: w, clientHeight: h } = this.container;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}
