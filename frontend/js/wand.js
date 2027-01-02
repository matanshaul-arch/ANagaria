// The wand (task 27): point at a cell to light it, hold to step closer and read what is in it. Display only.
import * as THREE from "three";
import { cellWidth } from "./geometry.js";
import { HE } from "./strings.he.js";

const GOLD = 0xe0a52b, BAR = 0.024, GLIDE_MS = 900;
const KINDS = { hang: HE.ui5, shelves: HE.designer64, drawers: HE.designer65, combo: HE.wand1 };
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.classList.contains("a11y-calm");
const ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
const same = (a, b) => a && b && a.wall === b.wall && a.cell === b.cell;

/** The words on the card, from the design itself. */
export function describeCell(data, { wall, cell }) {
  const it = data.walls[wall].cells[cell], width = Math.round(cellWidth(data.walls[wall]) / 10);
  const title = data.walls.length > 1 ? `${HE.chat26} ${wall + 1}, ${HE.designer76} ${cell + 1}` : `${HE.designer76} ${cell + 1}`;
  return { title, lines: [KINDS[it.kind] ?? it.kind, `${HE.wand2} ${it.shelves}`, `${HE.wand3} ${it.drawers}`, `${HE.wand4} ${width} ${HE.apprentice2}`] };
}

/** A golden frame around the opening of a cell, placed over the viewer's click target. */
function frameFor(hit, opacity) {
  const { width: w, height: h, depth: d } = hit.geometry.parameters, frame = new THREE.Group();
  hit.updateWorldMatrix(true, false);
  hit.matrixWorld.decompose(frame.position, frame.quaternion, frame.scale);
  const material = new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity });
  [[w, BAR, 0, h / 2], [w, BAR, 0, -h / 2], [BAR, h, -w / 2, 0], [BAR, h, w / 2, 0]].forEach(([bw, bh, x, y]) => {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, 0.01), material);
    bar.position.set(x, y, d / 2 + 0.012);
    frame.add(bar);
  });
  return frame;
}

const dispose = (group) => group?.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });

export function createWand(viewer, stage, { data, announce, onSelect }) {
  const card = document.createElement("div");
  card.className = "wand-card";
  const close = Object.assign(document.createElement("button"), { type: "button", className: "btn sm", textContent: HE.designer46 });
  let hover = null, selected = null, frames = [], hidden = [], frame = null;

  const hitOf = (cell) => cell && (viewer.hits || []).find((h) => same(h.userData.cell, cell));

  /** Where the camera stands to look at a cell. */
  function poseFor(hit) {
    const { height: h, width: w, depth: d } = hit.geometry.parameters, camera = viewer.camera;
    hit.updateWorldMatrix(true, false);
    const center = hit.getWorldPosition(new THREE.Vector3()), turn = hit.getWorldQuaternion(new THREE.Quaternion());
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    const far = Math.max(h / 2 / tan, w / 2 / (tan * camera.aspect)) * 1.45 + d / 2;
    return { center, eye: center.clone().addScaledVector(new THREE.Vector3(0.14, 0.1, 1).normalize().applyQuaternion(turn), far) };
  }

  /** The selected wall's doors, and any other wall standing between the camera and the cell (walk-in closets). */
  function inTheWay(hit) {
    const { width: w, height: h, depth: d } = hit.geometry.parameters, { eye } = poseFor(hit);
    const points = [[0, 0], [-1, -1], [-1, 1], [1, -1], [1, 1]].map(([x, y]) => hit.localToWorld(new THREE.Vector3((x * w) / 2.2, (y * h) / 2.2, d / 2)));
    const ray = new THREE.Ray(), at = new THREE.Vector3();
    const walls = data().walls.map((_, i) => viewer.root.children[i]).filter((wall, i) => {
      if (i === selected.wall) return false;
      const box = new THREE.Box3().setFromObject(wall);
      return points.some((p) => {
        ray.set(eye, p.clone().sub(eye).normalize());
        return ray.intersectBox(box, at) && eye.distanceTo(at) < eye.distanceTo(p) - 0.02;
      });
    });
    return [...walls, ...viewer.parts.filter((part) => part.kind === "doors" && part.wall === selected.wall).flatMap((part) => part.objs)];
  }

  /** Redrawn from the current model. The viewer asks for this after every rebuild. */
  function draw() {
    hidden.forEach((o) => { o.visible = true; });
    hidden = selected && hitOf(selected) ? inTheWay(hitOf(selected)).filter((o) => o.visible) : [];
    hidden.forEach((o) => { o.visible = false; });
    frames.forEach((f) => { viewer.scene.remove(f); dispose(f); });
    frames = [[selected, 1], [same(hover, selected) ? null : hover, 0.55]]
      .map(([cell, opacity]) => { const hit = hitOf(cell); return hit && frameFor(hit, opacity); })
      .filter(Boolean);
    frames.forEach((f) => viewer.scene.add(f));
  }

  /** Glide until the cell fills most of the height of the view. */
  function approach(hit) {
    const camera = viewer.camera, controls = viewer.controls, { center, eye: to } = poseFor(hit);
    const from = camera.position.clone(), aimFrom = controls.target.clone(), start = performance.now();
    cancelAnimationFrame(frame);
    const step = (now) => {
      const k = calm() ? 1 : ease(Math.min(1, Math.max(0, now - start) / GLIDE_MS));
      camera.position.lerpVectors(from, to, k);
      controls.target.lerpVectors(aimFrom, center, k);
      if (k < 1) frame = requestAnimationFrame(step);
    };
    step(start);
  }

  function show(cell, speak = true) {
    const { title, lines } = describeCell(data(), cell);
    const strong = document.createElement("strong");
    strong.textContent = title;
    card.replaceChildren(strong, ...lines.map((text) => Object.assign(document.createElement("span"), { textContent: text })), close);
    stage.append(card);
    if (speak) announce(`${title}: ${lines.join(", ")}`);
  }

  const wand = {
    /** The finger is at (x, y) of the view, or null when it is not pointing. */
    aim(point) {
      const cell = point && !viewer.assembling ? viewer.pick(point.x, point.y) : null;
      if (!same(cell, hover) && (cell || hover)) { hover = cell; draw(); }
    },
    select(point) {
      const cell = viewer.pick(point.x, point.y);
      if (viewer.assembling || !hitOf(cell) || same(cell, selected)) return;
      viewer.clearSpotlight();  // one highlight at a time
      viewer._releaseCamera();  // and one thing moving the camera
      selected = cell;
      onSelect();
      draw();
      approach(hitOf(cell));
      show(cell);
    },
    /** The design was redrawn: move the frame and rewrite the card, or drop them if the cell is gone. */
    refresh() {
      if (selected && !hitOf(selected)) return wand.clear();
      draw();
      if (selected) show(selected, false);
    },
    /** Something else took over the camera. */
    release() { cancelAnimationFrame(frame); },
    clear() {
      wand.release();
      hover = selected = null;
      draw();
      card.remove();
    },
    get selected() { return selected; },
  };
  close.addEventListener("click", () => { wand.clear(); viewer.fit(); });
  viewer.handWand = wand;  // the viewer reports rebuilds, camera moves and pictures
  return wand;
}
