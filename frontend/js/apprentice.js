// The drawing side of "what can I reach?" (task 21): a wizard's apprentice next to the closet with a raised wand, a gold line at
// the height of the hand, and striped, dashed, labelled marks on what is too high. Original artwork drawn in code. Display only.
import * as THREE from "three";
import { CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import { cellHeights, cellWidth } from "./geometry.js";
import { STOOL_CM } from "./reach.js";
import { HE } from "./strings.he.js";

const M = (mm) => mm / 1000;
const GOLD = 0xc98a12, BAD = "#b3261e";
const solid = (color, roughness = 0.8) => new THREE.MeshStandardMaterial({ color, roughness });

/** Diagonal stripes, so the mark does not rely on colour alone. */
function stripes() {
  const c = document.createElement("canvas");
  c.width = c.height = 32;
  const g = c.getContext("2d");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, 32, 32);
  g.strokeStyle = BAD;
  g.lineWidth = 11;
  for (const x of [-32, 0, 32]) { g.beginPath(); g.moveTo(x - 4, 36); g.lineTo(x + 36, -4); g.stroke(); }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  return map;
}

function label(text, color) {
  const el = document.createElement("div");
  el.textContent = text;
  el.setAttribute("aria-hidden", "true");  // the same facts are in the sentence and the list
  Object.assign(el.style, { color, font: "700 13px Heebo, sans-serif", background: "#fff", padding: "1px 7px", borderRadius: "10px",
    border: `1.5px solid ${color}`, left: "0", top: "0", whiteSpace: "nowrap" });
  return new CSS2DObject(el);
}

const add = (parent, geo, material, x, y, z) => {
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
};

/** A limb between two points. */
function limb(parent, material, a, b, r1, r2) {
  const from = new THREE.Vector3(...a), to = new THREE.Vector3(...b);
  const mesh = add(parent, new THREE.CylinderGeometry(r2, r1, from.distanceTo(to), 12), material, 0, 0, 0);
  mesh.position.copy(from).add(to).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.sub(from).normalize());
}

/** The figure in metres, feet at y = 0: the head ends at `tall`, the raised hand at `hand`. The hat and the wand are extra. */
function figure(tall, hand) {
  const g = new THREE.Group(), t = tall, robe = solid(0x3b2f6b), trim = solid(0xd1a03a, 0.5), skin = solid(0xc99872), wood = solid(0x5a3a1e);
  add(g, new THREE.CylinderGeometry(t * 0.07, t * 0.16, t * 0.8, 24), robe, 0, t * 0.42, 0);
  add(g, new THREE.CylinderGeometry(t * 0.163, t * 0.166, t * 0.025, 24), trim, 0, t * 0.03, 0);
  add(g, new THREE.CylinderGeometry(t * 0.104, t * 0.108, t * 0.02, 24), trim, 0, t * 0.55, 0);
  add(g, new THREE.SphereGeometry(t * 0.065, 24, 16), skin, 0, t * 0.935, 0);
  add(g, new THREE.CylinderGeometry(t * 0.12, t * 0.12, t * 0.01, 24), robe, 0, t * 0.975, 0);
  const hat = add(g, new THREE.ConeGeometry(t * 0.07, t * 0.17, 24), robe, -t * 0.012, t * 1.06, 0);
  hat.rotation.z = 0.14;
  const shoulder = [t * 0.07, t * 0.79, 0], top = [t * 0.13, hand - t * 0.02, 0];
  limb(g, robe, shoulder, [t * 0.115, (t * 0.79 + hand) / 2, 0], t * 0.036, t * 0.034);
  limb(g, skin, [t * 0.115, (t * 0.79 + hand) / 2, 0], top, t * 0.02, t * 0.018);
  add(g, new THREE.SphereGeometry(t * 0.02, 16, 12), skin, ...top);
  limb(g, robe, [-t * 0.07, t * 0.79, 0], [-t * 0.13, t * 0.5, t * 0.02], t * 0.036, t * 0.03);
  add(g, new THREE.SphereGeometry(t * 0.022, 16, 12), skin, -t * 0.133, t * 0.485, t * 0.02);
  const tip = [t * 0.2, hand + t * 0.12, 0];
  limb(g, wood, top, tip, 0.008, 0.004);
  const star = new THREE.MeshBasicMaterial({ color: 0xffc94d });
  add(g, new THREE.OctahedronGeometry(0.028), star, ...tip);
  [[0.07, 0.03], [-0.05, 0.06], [0.03, 0.1], [0.1, -0.05]].forEach(([x, y]) => add(g, new THREE.OctahedronGeometry(0.01), star, tip[0] + x, tip[1] + y, 0));
  return g;
}

function stool() {
  const g = new THREE.Group(), wood = solid(0x8a5a2b), h = STOOL_CM / 100, star = new THREE.MeshBasicMaterial({ color: 0xffc94d });
  add(g, new THREE.CylinderGeometry(0.2, 0.2, 0.035, 28), wood, 0, h - 0.018, 0);
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3 + 0.5;
    limb(g, wood, [Math.cos(a) * 0.16, 0.07, Math.sin(a) * 0.16], [Math.cos(a) * 0.12, h - 0.03, Math.sin(a) * 0.12], 0.014, 0.018);
  }
  for (let i = 0; i < 9; i++) add(g, new THREE.OctahedronGeometry(0.011), star, Math.cos(i * 0.7) * 0.22, 0.02 + (i % 3) * 0.02, Math.sin(i * 0.7) * 0.22);
  return g;  // the legs end above the floor: it floats
}

/** What a person of `cm` standing next to the closet sees. `frames` are the wall groups, whose position each mark copies. */
export function buildReach({ data, c, frames, cm, reach, lift, items }) {
  const group = new THREE.Group(), body = new THREE.Group(), marks = new THREE.Group();
  const D = M(data.depth), hand = M(reach) - lift, side = data.walls[1] ? M(data.walls[1].width) : 0;
  const person = figure(cm / 100, hand);
  person.position.set(-0.62, 0, side ? D + side + 0.2 : D + 0.3);  // beside the closet, clear of an open door and of a side wall
  body.add(person);
  if (lift) {
    const s = stool();
    s.position.set(person.position.x, 0, person.position.z);
    group.add(s);
  }
  const note = label(`${HE.apprentice1} ${Math.round(reach / 10)} ${HE.apprentice2}`, "#6b4a00");
  note.position.set(person.position.x - 0.3, hand + 0.32 * (cm / 160), person.position.z);
  body.add(note);
  const gold = new THREE.MeshBasicMaterial({ color: GOLD });
  const place = (wi, parent) => {
    const g = new THREE.Group();
    g.position.copy(frames[wi].position);
    g.quaternion.copy(frames[wi].quaternion);
    parent.add(g);
    return g;
  };
  data.walls.forEach((wall, wi) => add(place(wi, body), new THREE.BoxGeometry(M(wall.width), 0.008, 0.008), gold, M(wall.width) / 2, hand, D + 0.012));

  const map = stripes(), p = M(c.panel), dash = new THREE.LineDashedMaterial({ color: BAD, dashSize: 0.04, gapSize: 0.025 });
  items.forEach((item) => {
    const wall = data.walls[item.wall], cw = M(cellWidth(wall)), g = place(item.wall, marks), rail = item.kind === "rail";
    const { shelves, rail: railAt } = cellHeights(wall.cells[item.cell], data.height, c);
    const y = M(rail ? railAt : shelves[item.index]), w = cw - p, x = (item.cell + 0.5) * cw;
    const geo = new THREE.BoxGeometry(w, rail ? 0.034 : p + 0.014, rail ? 0.034 : D - 0.03);
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w * 14, uv.getY(i) * 0.5);
    const mark = add(g, geo, new THREE.MeshBasicMaterial({ map }), x, y, D / 2);
    const box = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(w - 0.01, 0.075, rail ? 0.075 : D)), dash);
    box.computeLineDistances();
    mark.add(box);
    const text = label(rail ? HE.apprentice3 : HE.apprentice4, BAD);
    text.position.set(x, y - 0.1, D);  // under the board, so the stripes stay in view
    g.add(text);
  });
  group.add(body, marks);
  return { group, body, marks };
}
