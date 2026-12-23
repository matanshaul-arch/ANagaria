import { he } from "./strings.he.js";
// Interactive 3D wardrobe (D06/FR-06). Geometry is rebuilt from the configuration state only.
// Visualization, not a manufacturing drawing.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/addons/renderers/CSS2DRenderer.js";
import { cellWidth, doorCount, hasRail } from "./geometry.js";
import { buildBackdrop } from "./backdrop.js";
import { buildRoom } from "./room.js";
import { boardGeometry, buildReflections, cornerTexture, grainAxis, isPlain, woodMaps } from "./finish.js";
import { explodeOffset, KINDS, partTarget, STEPS } from "./explode.js";

const M = (mm) => mm / 1000;
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#888";
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const ease = (t) => 1 - Math.pow(1 - t, 3); // close to cubic-bezier(.2,.7,.2,1)

function glowTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d");
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, "rgba(255,255,255,0.85)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

export class Viewer {
  constructor(container, { onCellClick, onSampleSelect = () => {} }) {
    this.container = container;
    this.onCellClick = onCellClick;
    this.onSampleSelect = onSampleSelect;
    this.materials = {};
    this.sampleLayouts = new Map();
    this.sampleSelection = null;
    this.sampleRails = new Map();
    this.garments = [];
    this.mode = "wood";
    this.doorT = 1;
    this.doorTarget = 1;
    this.lighting = false;
    this.lampStyle = { color: "amber", shape: "strip", size: 100, intensity: 80, position: 0, shadow: 40 };
    this.lampPositions = new Map();
    this.selectedLamp = null;
    this.structureKey = null;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;  // redrawn only when something moves, see _moved
    const canvas3d = this.renderer.domElement;
    canvas3d.tabIndex = 0;
    canvas3d.setAttribute("role", "application");
    canvas3d.setAttribute("aria-label", he("a11y_viewer"));
    container.append(canvas3d);
    this.description = document.createElement("p");
    this.description.id = "viewer-description";
    this.description.className = "sr-only";
    container.append(this.description);
    canvas3d.setAttribute("aria-describedby", this.description.id);
    canvas3d.addEventListener("keydown", (event) => this._onKey(event));
    // A phone can drop the 3D context in the background; the reflections are then drawn again.
    canvas3d.addEventListener("webglcontextrestored", () => { this.reflections = {}; this._applyMode(); });
    this.labels = new CSS2DRenderer();
    Object.assign(this.labels.domElement.style, { position: "absolute", inset: "0", zIndex: "1", pointerEvents: "none" });
    container.append(this.labels.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.05, 100);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.55;
    this.ambient = new THREE.HemisphereLight(0xffffff, 0x8a7a66, 1.6);
    this.scene.add(this.ambient);
    this.controls.addEventListener("start", () => { this.finishAssembly(); this.cameraMove = null; });
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(2, 4, 5);
    sun.shadow.mapSize.setScalar(matchMedia("(max-width: 760px)").matches ? 1024 : 2048);
    sun.shadow.radius = 5;
    sun.shadow.normalBias = 0.02;
    Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -4, near: 0.5, far: 16 });
    this.scene.add(sun, sun.target);
    this.sun = sun;
    this.grid = new THREE.GridHelper(12, 60, css("--ln"), css("--ln"));
    this.scene.add(this.grid);
    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.backdrops = { magic: buildBackdrop(THREE), room: buildRoom(THREE) };
    this.atmosphere = "day";
    this.parts = [];
    this.explode = { on: false, amount: 1, step: null, highlight: null };
    this.explodeT = 0;
    this.cameraMove = null;
    for (const one of Object.values(this.backdrops)) this.scene.add(one.group);

    this.lineMat = new THREE.LineBasicMaterial({ color: css("--ink") });
    this.dashMat = new THREE.LineDashedMaterial({ color: css("--ink"), dashSize: 0.03, gapSize: 0.02 });
    this.dimMat = new THREE.LineBasicMaterial({ color: css("--grt") });
    this.metal = new THREE.MeshStandardMaterial({ color: 0xb9bcc0, metalness: 0.9, roughness: 0.3 });
    this.black = new THREE.MeshStandardMaterial({ color: 0x232323, metalness: 0.55, roughness: 0.38 });
    this.brass = new THREE.MeshStandardMaterial({ color: 0xb08d57, metalness: 0.8, roughness: 0.35 });
    this.mirror = new THREE.MeshStandardMaterial({ color: 0xdfe7ea, metalness: 1, roughness: 0.06 });
    this.corners = new THREE.MeshBasicMaterial({ color: 0x1a0f06, map: cornerTexture(THREE), transparent: true, opacity: 0.5, depthWrite: false });
    this.seam = new THREE.MeshBasicMaterial({ color: 0x120b06 });
    this.reflections = {};
    this.led = new THREE.MeshBasicMaterial({ color: 0xffd085 });
    this.glow = new THREE.MeshBasicMaterial({ color: 0xffbd60, map: glowTexture(), transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
    this.lampShadow = new THREE.MeshBasicMaterial({ color: 0x000000, map: this.glow.map, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
    this.lampSelection = new THREE.MeshBasicMaterial({ color: 0xffe18a, side: THREE.DoubleSide, depthTest: false });
    this.sampleMats = [0x527e9b, 0xb96a50, 0x70937a, 0xe0c89e].map(
      (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.9 })
    );
    this.hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
    this.badMat = new THREE.MeshBasicMaterial({ color: css("--bad"), transparent: true, opacity: 0.22, depthWrite: false });
    this.selMat = new THREE.LineBasicMaterial({ color: css("--gr") });
    this.partFill = new THREE.MeshBasicMaterial({ color: 0x35c49a, transparent: true, opacity: 0.6, depthWrite: false });
    this.selFill = new THREE.MeshBasicMaterial({ color: css("--gr"), transparent: true, opacity: 0.22, depthWrite: false });
    this.badLine = new THREE.LineBasicMaterial({ color: css("--bad") });

    this._bindPointer();
    reducedMotion.addEventListener("change", (event) => {
      if (event.matches) {
        this._animateDoors(true);
        this._updateLighting();
      }
    });
    new ResizeObserver(() => this._resize()).observe(container);
    this._resize();
    this._loop();
  }

  setMaterials(list) {
    for (const { body, dark } of Object.values(this.materials)) for (const one of [body, dark]) {
      one.map?.dispose();
      one.bumpMap?.dispose();
      one.dispose();
    }
    this.materials = Object.fromEntries(list.map((m) => {
      const plain = isPlain(m.color);
      const body = new THREE.MeshStandardMaterial({ color: plain ? m.color : 0xffffff, roughness: plain ? 0.42 : 0.6 });
      if (plain) body.color.multiplyScalar(0.9);  // paint keeps room for highlights instead of burning out
      // The back board is the same wood, a little deeper in tone.
      const dark = new THREE.MeshStandardMaterial({ color: plain ? m.edge : 0xc4bcb4, roughness: 0.75 });
      return [m.code, { body, dark, grain: plain ? null : [m.color, m.edge] }];
    }));
  }

  // The grain is drawn when a material is first shown, so opening the page does not wait for all of them.
  _paintGrain(mat) {
    if (!mat?.grain) return;
    const [map, relief] = woodMaps(THREE, ...mat.grain);
    mat.grain = null;
    for (const one of [mat.body, mat.dark]) Object.assign(one, { map, bumpMap: relief, bumpScale: 0.6, needsUpdate: true });
  }

  update(data, c, { selected = null, badCells = [], mode = this.mode, doorsOpen = true, samples = false } = {}) {
    this.finishAssembly();
    this.data = data;
    this.mode = mode;
    this.samples = samples && mode !== "lines" && !this.explode.on;
    this.sampleInteractive = this.samples && doorsOpen;
    this.doorTarget = doorsOpen ? 1 : 0;
    this._dispose();
    this.sampleRails.clear();
    this.garments = [];
    this.doors = [];
    this.hits = [];
    this.ledMeshes = [];
    this.parts = [];
    const mat = this.materials[data.material] || Object.values(this.materials)[0];
    this._paintGrain(mat);
    this.boards = 0;
    data.walls.forEach((wall, wi) => this.root.add(this._wall(data, wall, wi, c, mat, selected, badCells)));
    if (this.sampleSelection && !this.sampleRails.has(this.sampleSelection.key)) this.sampleSelection = null;
    this._dims(data);
    this._partLabels();
    this._placeRoom(data);
    this._applyMode();
    const key = `${data.category}:${data.walls.length}`;
    if (key !== this.structureKey) { this.structureKey = key; this.cameraBack = null; this.fit(); }
    this._animateDoors(false);  // place rebuilt doors at the current animation point
    this._explodeFrame(Infinity);
    this._updateLighting();
  }

  setDoors(open) { this.doorTarget = open ? 1 : 0; if (reducedMotion.matches) this.doorT = this.doorTarget; }

  setLighting(on) {
    this.lighting = on;
    this.ambient.intensity = on ? 0.75 : 1.6;
    this.sun.intensity = on ? 0.7 : 1.6;
    this._applyMode();
    this._updateLighting();
  }

  setLampStyle(style) {
    this.lampStyle = style;
    this._updateLighting();
  }

  setLampPosition(id, position) {
    if (!id) return;
    this.lampPositions.set(id, position);
    this._updateLighting();
  }

  setSelectedLamp(id) {
    this.selectedLamp = id || null;
    this._updateLighting();
  }

  _updateLighting() {
    const strength = this.lighting && !this.explodeT ? ease(this.doorT) * this.lampStyle.intensity / 100 : 0;
    const colors = { amber: 0xffc66b, gryffindor: 0xff4141, slytherin: 0x41d27d, ravenclaw: 0x60a7ff, hufflepuff: 0xffdc43 };
    this.led.color.setHex(colors[this.lampStyle.color]);
    this.led.color.multiplyScalar(strength);
    this.glow.color.setHex(colors[this.lampStyle.color]);
    this.glow.opacity = strength * 0.75;
    this.lampShadow.opacity = strength * this.lampStyle.shadow / 100 * 0.55;
    const scale = this.lampStyle.size / 100;
    (this.ledMeshes || []).forEach((mesh) => {
      const type = mesh.userData.lampType;
      mesh.visible = strength > 0 && this.mode !== "lines" && (type === "selection" ? mesh.userData.lampId === this.selectedLamp : type === "wash" || type === "shadow" || type === this.lampStyle.shape);
      if (type === "strip") mesh.scale.set(scale, scale, scale);
      if (["spots", "disc", "diamond", "square", "orb", "pyramid", "hexagon", "capsule"].includes(type)) mesh.scale.setScalar(scale);
      if (type === "wash" || type === "shadow") mesh.scale.set(Math.min(scale, 1), scale, 1);
      mesh.position.x = mesh.userData.baseX + (this.lampPositions.get(mesh.userData.lampId) || 0) / 100 * mesh.userData.travel;
    });
  }

  setMode(mode) { this.mode = mode; this._applyMode(); }

  // Export only physical parts, leaving selection volumes, labels and dimension lines behind.
  exportModel() {
    const copy = (object) => {
      if (object.isMesh && !object.userData.solid) return null;
      if (!object.isGroup && !object.isMesh) return null;
      const result = object.clone(false);
      result.visible = true;
      if (object.isMesh) {
        result.material = object.material.clone();
        result.material.visible = true;
      }
      object.children.forEach((child) => {
        const part = copy(child);
        if (part) result.add(part);
      });
      return result;
    };
    return this._assembled(() => copy(this.root));
  }

  // Run something on the whole wardrobe even while it is shown in parts.
  _assembled(run) {
    const apart = (this.parts || []).filter((part) => part.now || !part.object.visible);
    if (!this.explodeT && !apart.length) return run();
    const state = apart.map((part) => [part, part.now, part.object.visible]), before = this.explodeT;
    for (const part of apart) { part.now = 0; part.object.visible = true; }
    this.explodeT = 0;
    this._animateDoors(false);
    this._placeParts();
    try { return run(); } finally {
      for (const [part, now, visible] of state) { part.now = now; part.object.visible = visible; }
      this.explodeT = before;
      this._animateDoors(false);
      this._placeParts();
    }
  }

  fit() {
    const box = new THREE.Box3().setFromObject(this.root);
    const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
    const r = Math.max(size.x, size.y, size.z);
    this.controls.target.copy(center);
    this.cameraMove = null;
    if (this.explode.on) { this._frameParts(true); return; }
    const walkin = this.data?.category === "walkin";
    // Distance that fits the largest side in the narrower field of view, plus margin for labels.
    const fov = THREE.MathUtils.degToRad(this.camera.fov) * Math.min(1, this.camera.aspect);
    const dist = (r / 2 / Math.tan(fov / 2)) * 1.9;
    const dir = new THREE.Vector3(walkin ? 0.45 : 0.2, 0.15, 1).normalize();
    this.camera.position.copy(center).addScaledVector(dir, dist);
    this.controls.update();
  }

  async shareImage({ dimensions, price, example }) {
    await document.fonts.ready;
    this.finishAssembly?.();
    const canvas = document.createElement("canvas");
    canvas.width = 3840;
    canvas.height = 2160;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    const background = ctx.createRadialGradient(1920, 760, 100, 1920, 900, 2300);
    background.addColorStop(0, "#594731");
    background.addColorStop(0.48, "#263346");
    background.addColorStop(1, "#101827");
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // A restrained gold star field gives the catalogue its magical accent.
    ctx.fillStyle = "#eac781";
    for (let i = 0; i < 95; i++) {
      const x = (i * 7919 + 83) % 3840, y = (i * 3571 + 41) % 1680;
      if (x > 480 && x < 3360 && y > 160) continue;
      ctx.globalAlpha = 0.22 + (i % 5) * 0.09;
      ctx.beginPath();
      ctx.arc(x, y, 2 + i % 4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    const renderer = this.renderer, size = renderer.getSize(new THREE.Vector2());
    const ratio = renderer.getPixelRatio(), backgroundBefore = this.scene.background;
    const modeBefore = this.mode, atmosphereBefore = this.atmosphere;
    // The catalogue picture shows the true wood colour, so it is always lit neutrally.
    this.mode = "wood";
    this.atmosphere = "none";
    this._applyMode();
    const camera = this.camera.clone();
    camera.aspect = 3240 / 1640;
    const bounds = this._assembled(() => new THREE.Box3().setFromObject(this.root));
    const center = bounds.getCenter(new THREE.Vector3());
    const direction = this.camera.position.clone().sub(this.controls.target).normalize();
    const vertical = THREE.MathUtils.degToRad(camera.fov / 2);
    camera.position.copy(center).add(direction);
    camera.lookAt(center);
    const inverse = camera.quaternion.clone().invert();
    let distance = 0;
    for (const x of [bounds.min.x, bounds.max.x])
      for (const y of [bounds.min.y, bounds.max.y])
        for (const z of [bounds.min.z, bounds.max.z]) {
          const corner = new THREE.Vector3(x, y, z).sub(center).applyQuaternion(inverse);
          distance = Math.max(distance, corner.z + Math.max(
            Math.abs(corner.y) / Math.tan(vertical),
            Math.abs(corner.x) / (Math.tan(vertical) * camera.aspect)
          ) / 0.86);
        }
    camera.position.copy(center).addScaledVector(direction, distance);
    camera.updateProjectionMatrix();
    const shadow = ctx.createRadialGradient(1920, 1580, 10, 1920, 1580, 650);
    shadow.addColorStop(0, "#080c15aa");
    shadow.addColorStop(1, "#080c1500");
    ctx.fillStyle = shadow;
    ctx.save();
    ctx.translate(1920, 1580);
    ctx.scale(1.8, 0.22);
    ctx.translate(-1920, -1580);
    ctx.fillRect(1270, 930, 1300, 1300);
    ctx.restore();
    const helpers = [];
    this.root.traverse((object) => {
      if (object.isLine || object.isCSS2DObject || (object.isMesh && !object.userData.solid)) {
        helpers.push([object, object.visible]); object.visible = false;
      }
    });
    const gridVisible = this.grid.visible;
    this.grid.visible = false;
    try {
      renderer.setPixelRatio(1);
      renderer.setSize(3240, 1640, false);
      this.scene.background = null;
      renderer.setClearColor(0x000000, 0);
      this._assembled(() => renderer.render(this.scene, camera));
      ctx.drawImage(renderer.domElement, 300, 60);
    } finally {
      helpers.forEach(([object, visible]) => { object.visible = visible; });
      this.grid.visible = gridVisible;
      this.scene.background = backgroundBefore;
      this.mode = modeBefore;
      this.atmosphere = atmosphereBefore;
      this._applyMode();
      renderer.setClearColor(0x000000, 1);
      renderer.setPixelRatio(ratio);
      renderer.setSize(size.x, size.y, false);
      renderer.render(this.scene, this.camera);
    }
    ctx.direction = "rtl";
    ctx.textAlign = "right";
    ctx.fillStyle = "#e8c57c";
    ctx.fillRect(240, 1750, 3360, 3);
    ctx.font = "700 76px Heebo, Arial, sans-serif";
    ctx.fillStyle = "#fff4d8";
    ctx.fillText((he("viewer3d_js_0381")), 3580, 1860);
    ctx.font = "500 52px Heebo, Arial, sans-serif";
    ctx.fillStyle = "#e4e5e9";
    ctx.fillText(dimensions, 3580, 1960);
    ctx.fillText(price, 3580, 2050);
    if (example) {
      ctx.textAlign = "left";
      ctx.font = "400 38px Heebo, Arial, sans-serif";
      ctx.fillText((he("panel_js_0336")), 250, 2050);
    }
    return new Promise((resolve, reject) => canvas.toBlob(
      (blob) => blob ? resolve(blob) : reject(new Error("Image encoding failed")), "image/png"
    ));
  }

  // ---------- building ----------

  _box(w, h, d, material, x, y, z, parent, solid = true, kind = null) {
    const geometry = solid ? boardGeometry(THREE, w, h, d, { axis: grainAxis(kind), seed: this.boards++, radius: kind === "door" ? 0.004 : 0.0025 }) : new THREE.BoxGeometry(w, h, d);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.userData.solid = solid;
    mesh.castShadow = mesh.receiveShadow = solid;
    mesh.userData.assemblyPhase = this.buildPhase || "body";
    parent.add(mesh);
    return mesh;
  }

  // Register a part of the wardrobe that can be taken apart. Its place is relative to its own wall.
  _part(object, kind, options) {
    this.parts.push({ object, kind, home: object.position.clone(), offset: new THREE.Vector3(...explodeOffset(kind, options)), now: 0 });
    return object;
  }

  _wall(data, wall, wi, c, mat, selected, badCells) {
    this.buildPhase = "body";
    const g = new THREE.Group();
    const W = M(wall.width), H = M(data.height), D = M(data.depth), p = M(c.panel);
    const W0 = M(data.walls[0].width);
    if (wi === 1) { g.rotation.y = Math.PI / 2; g.position.set(0, 0, D + W); }
    if (wi === 2) { g.rotation.y = -Math.PI / 2; g.position.set(W0, 0, D); }
    // Side walls of a walk-in also step outwards, so their parts do not meet in the middle.
    if (wi) { g.userData.home = g.position.clone(); g.userData.away = new THREE.Vector3(wi === 1 ? -1.4 : 1.4, 0, 1.2); }

    this._part(this._box(W, H, 0.006, mat.dark, W / 2, H / 2, 0.003, g, true, "back"), "back", { width: W });
    this._part(this._box(p, H, D, mat.body, p / 2, H / 2, D / 2, g, true, "side"), "side", { width: W, index: 0 });
    this._part(this._box(p, H, D, mat.body, W - p / 2, H / 2, D / 2, g, true, "side"), "side", { width: W, index: 1 });
    this._part(this._box(W, p, D, mat.body, W / 2, p / 2, D / 2, g), "bottom", { width: W });
    this._part(this._box(W, p, D, mat.body, W / 2, H - p / 2, D / 2, g), "top", { width: W });

    const cw = M(cellWidth(wall)), n = wall.cells.length;
    wall.cells.forEach((cell, ci) => {
      const x0 = ci * cw + (ci === 0 ? p : p / 2), x1 = (ci + 1) * cw - (ci === n - 1 ? p : p / 2);
      const iw = x1 - x0, cx = (x0 + x1) / 2, top = H - p;
      this.buildPhase = "partitions";
      if (ci) this._part(this._box(p, H - 2 * p, D - 0.006, mat.body, ci * cw, H / 2, D / 2 + 0.003, g, true, "partition"), "partition", { width: W });
      this.buildPhase = "drawers";
      let y = p;
      for (let d = 0; d < cell.drawers; d++) {
        const dh = M(c.drawer_height);
        this._part(this._box(iw - 0.004, dh - 0.006, p, mat.body, cx, y + dh / 2, D - p / 2 - 0.02, g), "drawer", { width: W });
        this._part(this._box(iw * 0.3, 0.012, 0.012, this.black, cx, y + dh * 0.75, D - 0.02 + 0.004, g), "drawer_handle", { width: W });
        y += dh;
      }
      const shelfTop = hasRail(cell) ? top - M(c.hang_height) : top;
      this.buildPhase = "shelves";
      // Soft darkness at the back of every compartment, between one shelf and the next.
      const gap = (shelfTop - y) / (cell.shelves + 1), levels = Array.from({ length: cell.shelves + 1 }, (_, s) => y + gap * s);
      levels.push(top);
      for (let s = 0; s < levels.length - 1; s++) {
        const shade = new THREE.Mesh(new THREE.PlaneGeometry(iw, levels[s + 1] - levels[s]), this.corners);
        shade.position.set(cx, (levels[s] + levels[s + 1]) / 2, 0.0085);
        shade.userData.contact = true;
        g.add(shade);
      }
      for (let s = 1; s <= cell.shelves; s++) {
        const lampId = `${wi}:${ci}:${s}`;
        const firstLampMesh = this.ledMeshes.length;
        const sy = y + ((shelfTop - y) * s) / (cell.shelves + 1);
        this._part(this._box(iw, p, D - 0.04, mat.body, cx, sy, D / 2, g), "shelf", { width: W });
        // A small emissive-looking strip and translucent wash avoid one costly light per shelf.
        const strip = this._box(Math.max(0.01, iw * 0.48), 0.009, 0.022, this.led, cx, sy - p / 2 - 0.004, D - 0.07, g, false);
        strip.userData.lampType = "strip";
        // The light from this shelf falls onto the horizontal surface immediately below it.
        const below = s === 1 ? y : y + ((shelfTop - y) * (s - 1)) / (cell.shelves + 1);
        const washDepth = Math.max(0.02, D - 0.08);
        const wash = new THREE.Mesh(new THREE.PlaneGeometry(Math.max(0.01, iw * 0.6), washDepth), this.glow);
        wash.rotation.x = -Math.PI / 2;
        wash.position.set(cx, below + p / 2 + 0.002, D / 2);
        g.add(wash);
        wash.userData.lampType = "wash";
        const shadow = new THREE.Mesh(new THREE.PlaneGeometry(Math.max(0.01, iw * 0.45), washDepth * 0.28), this.lampShadow);
        shadow.rotation.x = -Math.PI / 2;
        shadow.position.set(cx, below + p / 2 + 0.003, D / 2);
        shadow.userData.lampType = "shadow";
        g.add(shadow);
        this.ledMeshes.push(strip, wash, shadow);
        for (const offset of [-0.18, 0, 0.18]) {
          const spot = new THREE.Mesh(new THREE.SphereGeometry(0.015, 8, 6), this.led);
          spot.position.set(cx + offset * iw, sy - p / 2 - 0.005, D - 0.07);
          spot.userData.lampType = "spots";
          g.add(spot);
          this.ledMeshes.push(spot);
        }
        for (const [type, geometry] of [
          ["disc", new THREE.CylinderGeometry(0.04, 0.04, 0.012, 16)],
          ["diamond", new THREE.OctahedronGeometry(0.045, 0)],
          ["square", new THREE.BoxGeometry(0.07, 0.015, 0.07)],
          ["orb", new THREE.SphereGeometry(0.035, 12, 8)],
          ["pyramid", new THREE.ConeGeometry(0.045, 0.055, 4)],
          ["hexagon", new THREE.CylinderGeometry(0.04, 0.04, 0.016, 6)],
          ["capsule", new THREE.CapsuleGeometry(0.018, 0.10, 4, 8)],
        ]) {
          const lamp = new THREE.Mesh(geometry, this.led);
          if (type === "capsule") lamp.rotation.z = Math.PI / 2;
          lamp.position.set(cx, sy - p / 2 - 0.01, D - 0.07);
          lamp.userData.lampType = type;
          g.add(lamp);
          this.ledMeshes.push(lamp);
        }
        const marker = new THREE.Mesh(new THREE.RingGeometry(0.035, 0.043, 20), this.lampSelection);
        marker.position.set(cx, sy - p / 2 - 0.015, D + 0.025);
        marker.renderOrder = 10;
        marker.userData.lampType = "selection";
        g.add(marker);
        this.ledMeshes.push(marker);
        for (const mesh of this.ledMeshes.slice(firstLampMesh)) {
          mesh.userData.lampId = lampId;
          mesh.userData.baseX = mesh.position.x;
          mesh.userData.travel = iw * 0.22;
        }
        if (this.samples) this._towels(g, cx, sy + p / 2, D / 2, iw, D, Math.min(0.18, (shelfTop - y) / (cell.shelves + 1) - p));
      }
      if (hasRail(cell)) {
        const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, iw, 16), this.metal);
        rail.rotation.z = Math.PI / 2;
        rail.position.set(cx, top - 0.08, D / 2);
        rail.userData.solid = true;
        rail.userData.assemblyPhase = "shelves";
        rail.castShadow = true;
        g.add(this._part(rail, "rail", { width: W }));
        if (this.samples) this._dressRail(g, wi + ":" + ci, cx, top - 0.08, D / 2, iw, M(c.hang_height));
      }
      const bad = badCells.some((b) => b[0] === wi && b[1] === ci);
      const isSel = selected && selected.wall === wi && selected.cell === ci;
      const hit = this._box(iw, H - 2 * p, D, bad ? this.badMat : isSel ? this.selFill : this.hitMat, cx, H / 2, D / 2, g, false);
      hit.userData.cell = { wall: wi, cell: ci };
      this.hits.push(hit);
      if (bad || (selected && selected.wall === wi && selected.cell === ci)) {
        const outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(iw - 0.01, H - 2 * p - 0.01, D)), bad ? this.badLine : this.selMat);
        outline.position.copy(hit.position);
        outline.userData.always = true;
        g.add(outline);
      }
    });
    this.buildPhase = "doors";
    this._doors(data, wall, wi, c, mat, g, W, H, D, p);
    return g;
  }

  // Decorative samples are deliberately excluded from the physical model export.
  _towels(parent, x, y, z, width, depth, clearance) {
    if (clearance < 0.045 || width < 0.08) return;
    const w = Math.min(width * 0.72, 0.42), d = Math.min(depth * 0.62, 0.34);
    const h = Math.min(0.045, clearance / 3);
    for (let i = 0; i < 2; i++) {
      this._box(w, h, d, this.sampleMats[2 + i], x, y + h * (i + 0.5), z, parent, false);
    }
  }

  _dressRail(parent, key, x, y, z, width, space) {
    if (!this.sampleLayouts.has(key)) this.sampleLayouts.set(key, [{ type: "shirt", offset: 0.5 }]);
    const items = this.sampleLayouts.get(key);
    this.sampleRails.set(key, { width });
    const garmentWidth = Math.min(0.52, width / Math.max(1, items.length) * 0.84);
    items.forEach((item, index) => {
      const group = new THREE.Group();
      const travel = width - garmentWidth;
      group.position.set(x - travel / 2 + item.offset * travel, y, z + index * 0.002);
      group.userData.garment = { key, index, center: x, travel, angle: 0, velocity: 0 };
      this._shirt(group, 0, 0, 0, garmentWidth, space, item.type);
      parent.add(group);
      this.garments.push(group);
    });
  }

  addSample(type) {
    const key = this.sampleSelection?.key || this.sampleRails.keys().next().value;
    const rail = this.sampleRails.get(key), items = this.sampleLayouts.get(key);
    if (!rail || !items || items.length >= Math.min(5, Math.floor(rail.width / 0.26))) return false;
    items.push({ type: type === "coat" ? "coat" : "shirt", offset: 0.5 });
    items.forEach((item, i) => { item.offset = items.length === 1 ? 0.5 : i / (items.length - 1); });
    this.sampleSelection = { key, index: items.length - 1 };
    return true;
  }

  removeSample() {
    const selected = this.sampleSelection, items = this.sampleLayouts.get(selected?.key);
    if (!items || !items[selected.index]) return false;
    items.splice(selected.index, 1);
    this.sampleSelection = null;
    return true;
  }

  _shirt(parent, x, railY, z, width, space, type) {
    const w = width, h = Math.min(space * 0.78, type === "coat" ? 0.82 : 0.68);
    if (w < 0.06 || h < 0.08) return;
    const shape = new THREE.Shape();
    const points = type === "coat"
      ? [[-0.2, 0], [0.2, 0], [0.48, -0.2], [0.5, -0.72], [0.34, -0.74], [0.26, -0.32], [0.34, -1], [-0.34, -1], [-0.26, -0.32], [-0.34, -0.74], [-0.5, -0.72], [-0.48, -0.2]]
      : [[-0.22, 0], [0.22, 0], [0.5, -0.22], [0.36, -0.4],
        [0.25, -0.29], [0.25, -1], [-0.25, -1], [-0.25, -0.29], [-0.36, -0.4], [-0.5, -0.22]];
    points.forEach(([px, py], i) => i ? shape.lineTo(px * w, py * h) : shape.moveTo(px * w, py * h));
    shape.closePath();
    const shirt = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.018, bevelEnabled: false }), this.sampleMats[type === "coat" ? 1 : 0]);
    shirt.position.set(x, railY - 0.065, z);
    parent.add(shirt);
    const hanger = (ax, ay, bx, by) => {
      const dx = bx - ax, dy = by - ay;
      const bar = this._box(Math.hypot(dx, dy), 0.009, 0.009, this.sampleMats[3],
        x + (ax + bx) / 2, railY + (ay + by) / 2, z + 0.01, parent, false);
      bar.rotation.z = Math.atan2(dy, dx);
    };
    hanger(0, 0, -w * 0.22, -0.065);
    hanger(0, 0, w * 0.22, -0.065);
    hanger(-w * 0.22, -0.065, w * 0.22, -0.065);
  }

  // ---------- exploded view ----------

  // on: taken apart. amount: 0..1, how far. step: null for all parts, or an index in STEPS. highlight: a part kind.
  // covered: share of the stage (0..1) hidden by the controls at its top and bottom.
  setExplode({ on, amount = 1, step = null, highlight = null, reframe = false, covered = null }, instant = false) {
    this.finishAssembly();
    if (on && !this.explode.on) {
      // Opened again while the camera is still on its way back: keep the place it was going to.
      const { position, target } = this.cameraMove?.home ? this.cameraMove : { position: this.camera.position, target: this.controls.target };
      this.cameraBack = { position: position.clone(), target: target.clone() };
    }
    const leaving = !on && this.explode.on;
    this.explode = { on, amount, step, highlight };
    if (covered) this.covered = covered;
    this._highlightParts();
    if (instant) this._explodeFrame(Infinity);
    if (leaving) {
      const { position, target } = this.cameraBack || this._fitView();
      this._moveCamera(position, target);
      if (this.cameraMove) this.cameraMove.home = true;
    }
    else if (on && reframe) this._frameParts();
    this._showHelpers();
  }

  // The view that fit() would choose for the whole wardrobe, without moving the camera.
  _fitView() {
    const position = this.camera.position.clone(), target = this.controls.target.clone();
    this._assembled(() => this.fit());
    const view = { position: this.camera.position.clone(), target: this.controls.target.clone() };
    this.camera.position.copy(position);
    this.controls.target.copy(target);
    return view;
  }

  _explodeFrame(dt) {
    const speed = reducedMotion.matches ? Infinity : dt / 0.7;
    const approach = (from, to) => (from < to ? Math.min(to, from + speed) : Math.max(to, from - speed));
    const wasApart = this.explodeT > 0;
    let moved = dt === Infinity;
    const overall = approach(this.explodeT, this.explode.on ? 1 : 0);
    if (overall !== this.explodeT) { this.explodeT = overall; moved = true; }
    for (const part of this.parts) {
      const goal = this.explode.on ? partTarget(part.kind, this.explode.amount, this.explode.step) : { amount: 0, visible: true };
      // A part that joins at this step starts from its far position and is then seen on its own.
      if (goal.visible && !part.object.visible) { part.now = goal.amount; moved = true; }
      part.object.visible = goal.visible;
      const next = approach(part.now, goal.amount);
      if (next !== part.now) { part.now = next; moved = true; }
    }
    if (!moved) return;
    this._animateDoors(false);
    this._placeParts();
    if (wasApart !== this.explodeT > 0 || dt === Infinity) { this._updateLighting(); this._showHelpers(); }
  }

  _placeParts() {
    const shift = ease(this.explodeT);
    this.root.children.forEach((g) => {
      if (g.userData.away) g.position.copy(g.userData.home).addScaledVector(g.userData.away, shift);
    });
    for (const { object, home, offset, now } of this.parts) object.position.copy(home).addScaledVector(offset, ease(now));
    this._moved();
  }

  // Dimension lines, selection boxes and clothes belong to the whole wardrobe only.
  _showHelpers() {
    const apart = this.explodeT > 0;
    this.root.traverse((o) => {
      if (o.userData.always) o.visible = !apart;
      if (o.userData.partLabel) o.visible = apart && (this.explode.step === null || o.userData.partLabel - 1 === this.explode.step);
    });
    for (const hit of this.hits || []) hit.visible = !apart;
    for (const garment of this.garments) garment.visible = !apart;
    this.backdrops.room.setFurniture(!apart);
    this._applyMode();
  }

  // One numbered tag per build step, attached to the first part of that step.
  _partLabels() {
    const seen = new Set();
    for (const part of this.parts) {
      const step = STEPS.indexOf(KINDS[part.kind]);
      // The top board stands clear of the rest, so it carries the body's tag.
      if (seen.has(step) || (step === 0 && part.kind !== "top")) continue;
      seen.add(step);
      const el = document.createElement("div");
      el.textContent = `${step + 1} · ${he(`explode_step_${STEPS[step]}`)}`;
      Object.assign(el.style, { color: css("--on"), background: css("--gr"), font: "600 14px Heebo, sans-serif", padding: "2px 10px",
        borderRadius: "12px", left: "0", top: "0", whiteSpace: "nowrap" });
      const label = new CSS2DObject(el);
      label.userData.partLabel = step + 1;
      label.visible = false;
      const solid = part.object.isMesh ? part.object : part.object.children[0];
      if (solid.geometry?.parameters?.height && part.kind !== "rail") label.position.y = solid.geometry.parameters.height / 2 + 0.05;
      solid.add(label);
    }
  }

  _highlightParts() {
    for (const part of this.parts) {
      const solid = part.object.isMesh ? part.object : part.object.children[0];
      const old = solid.children.find((child) => child.userData.highlight);
      if (old) solid.remove(old);
      if (!this.explode.on || part.kind !== this.explode.highlight) continue;
      const fill = new THREE.Mesh(solid.geometry, this.partFill);
      fill.scale.setScalar(1.015);
      fill.userData.highlight = true;
      solid.add(fill);
    }
  }

  // Look at the parts from the side and slightly above, from far enough to see them all.
  _frameParts(instant = false) {
    const box = new THREE.Box3(), state = this.parts.map((part) => part.now), before = this.explodeT;
    this.parts.forEach((part) => { part.now = partTarget(part.kind, 1, null).amount; });
    this.explodeT = 1;
    this._animateDoors(false);
    this._placeParts();
    this.root.updateMatrixWorld(true);
    for (const part of this.parts) box.expandByObject(part.object);
    this.parts.forEach((part, i) => { part.now = state[i]; });
    this.explodeT = before;
    this._animateDoors(false);
    this._placeParts();
    if (box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3()), direction = new THREE.Vector3(0.85, 0.42, 1).normalize();
    const probe = this.camera.clone();
    probe.position.copy(center).add(direction);
    probe.lookAt(center);
    const inverse = probe.quaternion.clone().invert(), tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const { top, bottom } = this.covered || { top: 0, bottom: 0 };
    const free = Math.max(0.25, 1 - top - bottom) * 0.9;
    let distance = 0;
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      const corner = new THREE.Vector3(x, y, z).sub(center).applyQuaternion(inverse);
      distance = Math.max(distance, corner.z + Math.max(Math.abs(corner.y) / free, Math.abs(corner.x) / this.camera.aspect / 0.92) / tan);
    }
    center.y -= (bottom - top) * distance * tan;  // centre the parts in the free area
    this._moveCamera(center.clone().addScaledVector(direction, distance), center, instant);
  }

  _moveCamera(position, target, instant = false) {
    this.cameraMove = { from: this.camera.position.clone(), fromTarget: this.controls.target.clone(), position: position.clone(), target: target.clone(), t: 0 };
    if (instant || reducedMotion.matches) this._cameraFrame(Infinity);
  }

  _cameraFrame(dt) {
    const move = this.cameraMove;
    if (!move) return;
    move.t = Math.min(1, move.t + dt / 0.9);
    this.camera.position.lerpVectors(move.from, move.position, ease(move.t));
    this.controls.target.lerpVectors(move.fromTarget, move.target, ease(move.t));
    if (move.t === 1) this.cameraMove = null;
  }

  playAssembly(onFinish = () => {}) {
    this.finishAssembly();
    if (this.explode.on || this.explodeT) this.setExplode({ on: false }, true);
    if (this.cameraMove) this._cameraFrame(Infinity);
    if (reducedMotion.matches) { onFinish(); return false; }
    const phases = ["body", "partitions", "shelves", "drawers", "doors"];
    const parts = [];
    this.root.traverse((object) => {
      if (!object.isMesh || !object.userData.solid) return;
      for (let p = object.parent; p && p !== this.root; p = p.parent) {
        if (p.isMesh && p.userData.solid) return;
      }
      const phase = phases.indexOf(object.userData.assemblyPhase);
      if (phase >= 0) parts.push({ object, phase, position: object.position.clone(), visible: object.visible });
    });
    if (!parts.length) { onFinish(); return false; }
    const bounds = new THREE.Box3().setFromObject(this.root);
    this.assembly = { parts, start: performance.now(), onFinish,
      cameraPosition: this.camera.position.clone(), target: this.controls.target.clone() };
    this._createWand();
    const size = bounds.getSize(new THREE.Vector3()), center = bounds.getCenter(new THREE.Vector3());
    const outline = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(size.x, size.y, size.z)),
      new THREE.LineBasicMaterial({ color: 0xffdc83, transparent: true, opacity: 0, depthWrite: false })
    );
    outline.position.copy(center);
    this.scene.add(outline);
    this.assembly.outline = outline;
    this._assemblyFrame(this.assembly.start);
    this._showContact();
    return true;
  }

  _assemblyFrame(now) {
    if (!this.assembly) return;
    const progress = (now - this.assembly.start) / 3200;
    if (progress >= 1) { this.finishAssembly(); return; }
    const orbit = new THREE.Vector3().subVectors(this.assembly.cameraPosition, this.assembly.target);
    orbit.applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.20 * Math.sin(progress * Math.PI));
    this.camera.position.copy(this.assembly.target).add(orbit);
    this.camera.lookAt(this.assembly.target);
    this.assembly.outline.material.opacity = progress > 0.9
      ? 0.85 * Math.sin((progress - 0.9) * Math.PI / 0.1) : 0;
    const phaseParts = this.assembly.parts.filter((part) => part.phase === Math.min(4, Math.floor(progress * 5)));
    this.assembly.focus = phaseParts[Math.min(phaseParts.length - 1, Math.floor((progress * 5 % 1) * phaseParts.length))];
    const counts = [0, 0, 0, 0, 0], totals = [0, 0, 0, 0, 0];
    for (const part of this.assembly.parts) totals[part.phase]++;
    for (const part of this.assembly.parts) {
      const delay = 0.3 * counts[part.phase]++ / Math.max(1, totals[part.phase] - 1);
      const t = Math.max(0, Math.min(1, (progress * 5 - part.phase - delay) / 0.7));
      const amount = ease(t);
      part.object.visible = part.visible && t > 0;
      part.object.position.copy(part.position);
      if (part.phase === 4) part.object.position.z += (1 - amount) * 0.35;
      else part.object.position.y += (1 - amount) * 0.3;
    }
  }

  finishAssembly() {
    if (!this.assembly) return;
    const { parts, onFinish, cameraPosition, target, outline } = this.assembly;
    this.assembly = null;
    this._removeWand();
    this.camera.position.copy(cameraPosition);
    this.controls.target.copy(target);
    this.camera.lookAt(target);
    if (outline) {
      this.scene.remove(outline);
      outline.geometry.dispose();
      outline.material.dispose();
    }
    for (const part of parts) {
      part.object.position.copy(part.position);
      part.object.visible = part.visible;
    }
    this._showContact();
    this._moved();
    onFinish();
  }

  _createWand() {
    const wand = new THREE.Group();
    const wood = new THREE.MeshStandardMaterial({ color: 0x61351f, roughness: 0.55 });
    const gold = new THREE.MeshStandardMaterial({ color: 0xe3b65d, metalness: 0.65, roughness: 0.3 });
    const glow = new THREE.MeshBasicMaterial({ color: 0xffe7a0 });
    const piece = (geometry, material, y) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.y = y;
      wand.add(mesh);
    };
    piece(new THREE.CylinderGeometry(0.007, 0.025, 0.72, 12), wood, 0.36);
    piece(new THREE.CylinderGeometry(0.029, 0.035, 0.17, 12), wood, 0.085);
    for (const y of [0.025, 0.15, 0.19]) {
      piece(new THREE.CylinderGeometry(0.032, 0.032, 0.012, 12), gold, y);
    }
    piece(new THREE.SphereGeometry(0.022, 12, 8), glow, 0.72);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(48 * 3), 3));
    const sparks = new THREE.Points(geometry, new THREE.PointsMaterial({
      color: 0xffdf86, size: 0.035, transparent: true, opacity: 0.9,
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false
    }));
    sparks.frustumCulled = false;
    this.scene.add(wand, sparks);
    this.magic = { wand, sparks };
  }

  _magicFrame(now) {
    if (!this.magic || !this.assembly) return;
    const { wand, sparks } = this.magic;
    const progress = Math.min(1, (now - this.assembly.start) / 3200);
    const halfHeight = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * 1.5;
    const halfWidth = halfHeight * this.camera.aspect;
    const local = new THREE.Vector3(halfWidth * 0.75, -halfHeight * 0.85, -1.5);
    wand.position.copy(local.applyQuaternion(this.camera.quaternion).add(this.camera.position));
    const part = this.assembly.focus;
    const target = part ? part.object.getWorldPosition(new THREE.Vector3()) : this.controls.target;
    this.camera.updateMatrixWorld();
    const projected = target.clone().project(this.camera);
    const aim = Math.atan2(0.75 * halfWidth - projected.x * halfWidth,
      projected.y * halfHeight + halfHeight * 0.85);
    const tilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.08, 0,
      Math.max(0.15, Math.min(1.3, aim)) + 0.06 * Math.sin(progress * Math.PI * 10)));
    wand.quaternion.copy(this.camera.quaternion).multiply(tilt);
    wand.scale.setScalar(halfHeight * 1.25);
    wand.updateMatrixWorld(true);
    const tip = wand.localToWorld(new THREE.Vector3(0, 0.72, 0));
    const positions = sparks.geometry.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      const t = (i / positions.count + progress * 7) % 1;
      const p = tip.clone().lerp(target, t);
      const spread = Math.sin(t * Math.PI) * 0.12;
      p.x += Math.sin(i * 4.7 + now * 0.009) * spread;
      p.y += Math.cos(i * 2.3 + now * 0.008) * spread;
      p.z += Math.sin(i * 3.1) * spread;
      positions.setXYZ(i, p.x, p.y, p.z);
    }
    positions.needsUpdate = true;
  }

  _removeWand() {
    if (!this.magic) return;
    const { wand, sparks } = this.magic;
    this.scene.remove(wand, sparks);
    const materials = new Set();
    for (const object of [wand, sparks]) object.traverse((part) => {
      part.geometry?.dispose();
      if (part.material) materials.add(part.material);
    });
    materials.forEach((material) => material.dispose());
    this.magic = null;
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
      // The gap between closed doors is dark; once they open there is no gap to see.
      const seams = Array.from({ length: count - 1 }, (_, i) => {
        const seam = new THREE.Mesh(new THREE.PlaneGeometry(0.007, H - 0.004), this.seam);
        seam.position.set((i + 1) * cw, H / 2, D + 0.001);
        seam.userData.contact = true;
        g.add(seam);
        return seam;
      });
      this.doors.push((t) => { for (const seam of seams) seam.scale.x = t > 0.02 ? 1e-4 : 1; });
      for (let i = 0; i < count; i++) {
        const leftHinge = i % 2 === 0;
        const pivot = new THREE.Group();
        pivot.position.set(leftHinge ? i * cw : (i + 1) * cw, H / 2, D + p / 2);
        const door = this._box(cw - 0.005, H - 0.004, p, i === mirrorAt ? this.mirror : mat.body, (leftHinge ? 1 : -1) * cw / 2, 0, 0, pivot, true, "door");
        door.userData.door = true;
        addHandle(door, (leftHinge ? 1 : -1) * (cw / 2 - 0.05));
        g.add(this._part(pivot, "door", { width: W, index: i, count }));
        this.doors.push((t) => { pivot.rotation.y = (leftHinge ? -1 : 1) * t * THREE.MathUtils.degToRad(100); });
      }
    } else {
      const pw = W / count + 0.02;
      for (let i = 0; i < count; i++) {
        const front = i % 2 === 1, baseX = Math.min(Math.max(pw / 2, (i + 0.5) * (W / count)), W - pw / 2);
        const door = this._box(pw, H - 0.004, p, i === mirrorAt ? this.mirror : mat.body, baseX, H / 2, D + p * (front ? 1.7 : 0.5), g, true, "door");
        door.userData.door = true;
        addHandle(door, (i % 2 ? -1 : 1) * (pw / 2 - 0.04));
        this._part(door, "door", { width: W, index: i, count });
        const { home } = this.parts.at(-1);
        const shift = front ? -(W / count) : 0;
        this.doors.push((t) => { home.x = door.position.x = baseX + shift * t; });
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
    this._label(`${data.walls[0].width / 10} ${he("designer_js_0256")}`, new V(W / 2, H + 0.13, D));
    this._line(new V(W + 0.08, 0, D), new V(W + 0.08, H, D));
    this._label(`${data.height / 10} ${he("designer_js_0256")}`, new V(W + 0.12, H / 2, D));
    this._line(new V(-0.06, 0.01, 0), new V(-0.06, 0.01, D));
    this._label(`${he("designer_js_0255")}${data.depth / 10}`, new V(-0.1, 0.05, D / 2));
    data.walls.slice(1).forEach((w, i) => {
      const x = i === 0 ? D + 0.05 : W - D - 0.05;
      this._label(`${he("designer_js_0240")}${i + 2}: ${w.width / 10} ${he("designer_js_0256")}`, new V(x, H + 0.13, D + M(w.width) / 2));
    });
  }

  // "day", "warm" and "christmas" are moods of the realistic room; "magic" is the enchanted hall; "none" is a plain stage.
  setAtmosphere(name) {
    this.atmosphere = name;
    this._applyMode();
  }

  // Keep the scenery around the wardrobe whenever its size changes.
  _placeRoom(data) {
    const width = M(data.walls[0].width), deepest = Math.max(0, ...data.walls.slice(1).map((wall) => M(wall.width)));
    this.backdrops.room.fit({ width, height: M(data.height), depth: M(data.depth), wing: deepest });
    this.backdrops.magic.group.position.x = width / 2;
    this.sun.position.set(width / 2 + 2.4, 4.6, 5.5);
    this.sun.target.position.set(width / 2, 1, 0.3);
  }

  // Something that casts a shadow has changed.
  _moved() { this.renderer.shadowMap.needsUpdate = true; }

  _applyMode() {
    this._moved();
    const lines = this.mode === "lines", apart = this.explodeT > 0;
    const lit = this.lighting && !lines && !apart;  // the lamps are off while the wardrobe is in parts
    this.scene.background = new THREE.Color(css(lines ? "--bg" : "--stage"));
    if (lit) this.scene.background.multiplyScalar(0.55);
    this.grid.visible = lines;
    const { room, magic } = this.backdrops, inRoom = !lines && !["magic", "none"].includes(this.atmosphere);
    if (inRoom) room.setMood(this.atmosphere);
    room.group.visible = this.sun.castShadow = inRoom;
    magic.group.visible = !lines && this.atmosphere === "magic";
    const day = inRoom ? room.light : null;
    this.ambient.color.setHex(day ? day.sky : 0xffffff);
    this.ambient.groundColor.setHex(day ? day.ground : 0x8a7a66);
    const evening = lit ? 0.55 : 1; // dimmer room, so the cabinet lighting shows
    this.ambient.intensity = (day ? day.ambient : 1.6) * evening;
    this.sun.color.setHex(day ? day.sun : 0xffffff);
    this.sun.intensity = (day ? day.sunPower : 1.6) * evening;
    this.root.traverse((o) => {
      if (o.userData.edges) o.visible = lines;
      if (!o.isMesh || !o.userData.solid) return;
      o.material.visible = !lines || o.material === this.hitMat;
      if (lines && !o.userData.hasEdges) {
        const edges = new THREE.LineSegments(this._outline(o.geometry), o.userData.door ? this.dashMat : this.lineMat);
        if (o.userData.door) edges.computeLineDistances();
        edges.userData.edges = true;
        o.add(edges);
        o.userData.hasEdges = true;
      }
    });
    // Shared materials: restore visibility for the wood view.
    if (!lines) Object.values(this.materials).forEach((m) => { m.body.visible = m.dark.visible = true; });
    [this.metal, this.black, this.brass, this.mirror].forEach((m) => { m.visible = !lines; });
    this._reflect(lit || (inRoom && !apart && this.atmosphere !== "day"));
    this._showContact();
  }

  // Drawings show a board as a plain box, without its rounded rim.
  _outline(geometry) {
    const { width, height, depth } = geometry.parameters || {};
    const box = depth ? new THREE.BoxGeometry(width, height, depth) : geometry;
    const edges = new THREE.EdgesGeometry(box);
    if (box !== geometry) box.dispose();
    return edges;
  }

  // Corner darkness belongs to the finished wardrobe, not to loose parts or drawings.
  _showContact() {
    const whole = this.mode !== "lines" && !this.explodeT && !this.assembly;
    this.root.traverse((o) => { if (o.userData.contact) o.visible = whole; });
  }

  // Reflections follow the light in the room.
  _reflect(evening) {
    const key = evening ? "evening" : "day";
    const map = this.reflections[key] ||= buildReflections(THREE, this.renderer, evening);
    const set = (material, power) => { material.envMap = map; material.envMapIntensity = power; };
    for (const { body, dark } of Object.values(this.materials)) { set(body, 0.28); set(dark, 0.18); }
    for (const material of [this.metal, this.black, this.brass, this.mirror]) set(material, 1);
  }

  _dispose() {
    this.root.traverse((o) => {
      o.geometry?.dispose();
      if (o.isCSS2DObject) o.element.remove();
    });
    this.root.clear();
  }

  // ---------- interaction / loop ----------

  describe(text) {
    this.description.textContent = text;
  }

  // Keyboard equivalent of dragging and scrolling.
  _onKey(event) {
    // Browser zoom and history shortcuts stay with the browser.
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const turn = { ArrowLeft: [-0.15, 0], ArrowRight: [0.15, 0], ArrowUp: [0, -0.1], ArrowDown: [0, 0.1] }[event.key];
    const zoom = { "+": 0.9, "=": 0.9, "-": 1.1 }[event.key];
    if (!turn && !zoom) return;
    event.preventDefault();
    this.finishAssembly();
    this.cameraMove = null;
    const offset = this.camera.position.clone().sub(this.controls.target);
    const view = new THREE.Spherical().setFromVector3(offset);
    if (turn) {
      view.theta += turn[0];
      view.phi = Math.max(0.1, Math.min(this.controls.maxPolarAngle, view.phi + turn[1]));
    } else view.radius = Math.max(0.5, Math.min(30, view.radius * zoom));
    this.camera.position.copy(this.controls.target).add(offset.setFromSpherical(view));
    this.controls.update();
  }

  _bindPointer() {
    const el = this.renderer.domElement, ray = new THREE.Raycaster(), v = new THREE.Vector2();
    let down = null, drag = null;
    const aim = (e) => {
      const r = el.getBoundingClientRect();
      v.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(v, this.camera);
    };
    el.addEventListener("pointerdown", (e) => {
      if (!this.sampleInteractive || e.button !== 0) return;
      aim(e);
      const hit = ray.intersectObjects(this.garments, true)[0];
      if (!hit) return;
      let group = hit.object;
      while (group && !group.userData.garment) group = group.parent;
      if (!group) return;
      const info = group.userData.garment;
      this.sampleSelection = { key: info.key, index: info.index };
      this.onSampleSelect();
      const normal = new THREE.Vector3(0, 0, 1).transformDirection(group.parent.matrixWorld);
      const point = group.getWorldPosition(new THREE.Vector3());
      drag = { group, pointer: e.pointerId, plane: new THREE.Plane().setFromNormalAndCoplanarPoint(normal, point),
        lastX: e.clientX };
      el.setPointerCapture(e.pointerId);
      e.stopImmediatePropagation();
    }, true);
    el.addEventListener("pointermove", (e) => {
      if (!drag || e.pointerId !== drag.pointer) return;
      aim(e);
      const point = ray.ray.intersectPlane(drag.plane, new THREE.Vector3());
      if (point) {
        drag.group.parent.worldToLocal(point);
        const info = drag.group.userData.garment;
        const offset = Math.max(0, Math.min(1, (point.x - info.center) / info.travel + 0.5));
        this.sampleLayouts.get(info.key)[info.index].offset = offset;
        drag.group.position.x = info.center + (offset - 0.5) * info.travel;
        if (!reducedMotion.matches) info.velocity = Math.max(-3, Math.min(3, (e.clientX - drag.lastX) * 0.12));
        drag.lastX = e.clientX;
      }
      e.stopImmediatePropagation();
    }, true);
    const finishDrag = (e) => {
      if (!drag || e.pointerId !== drag.pointer) return;
      drag = null;
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      e.stopImmediatePropagation();
    };
    el.addEventListener("pointerup", finishDrag, true);
    el.addEventListener("pointercancel", finishDrag, true);
    el.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; });
    el.addEventListener("pointerup", (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
      aim(e);
      const hit = ray.intersectObjects(this.hits || [], false)[0];
      if (hit && !this.explodeT) this.onCellClick(hit.object.userData.cell);
    });
  }

  _animateDoors(instant) {
    if (instant || reducedMotion.matches) this.doorT = this.doorTarget;
    const open = ease(this.doorT) * (1 - (this.explodeT || 0));  // doors close as the wardrobe comes apart
    (this.doors || []).forEach((f) => f(open));
    this._moved();
  }

  _resize() {
    const { clientWidth: w, clientHeight: h } = this.container;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.labels.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  _loop() {
    let last = performance.now();
    const tick = (now) => {
      const dt = (now - last) / 1000;
      last = now;
      if (!reducedMotion.matches) for (const group of this.garments) {
        const info = group.userData.garment, step = Math.min(dt, 0.05);
        info.velocity += (-35 * info.angle - 7 * info.velocity) * step;
        info.angle += info.velocity * step;
        group.rotation.z = info.angle;
      }
      if (this.assembly) this._moved();
      this._assemblyFrame(now);
      if (this.doorT !== this.doorTarget) {
        const step = dt / 0.7;
        this.doorT = this.doorTarget > this.doorT ? Math.min(1, this.doorT + step) : Math.max(0, this.doorT - step);
        this._animateDoors(false);
        this._placeParts();
        this._updateLighting();
      }
      if (!this.assembly) this._explodeFrame(dt);
      this._cameraFrame(dt);
      this.controls.update();
      this._magicFrame(now);
      if (!reducedMotion.matches) for (const one of Object.values(this.backdrops)) if (one.group.visible) one.float(now);
      this.renderer.render(this.scene, this.camera);
      this.labels.render(this.scene, this.camera);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
}
