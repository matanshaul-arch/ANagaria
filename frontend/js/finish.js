// The look of the wardrobe's materials: wood grain, softened board edges, reflections and soft darkness in the corners.
// Everything is drawn in code from the material's own colours, so materials added by the carpenter work too.

// ---------- pure helpers (tested without WebGL) ----------

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

// Near-neutral colours are paint or lacquer, not wood, so they get no grain.
// Dark colours are judged by the plain difference: anthracite is grey although its ratio is not small.
export function isPlain(color) {
  const c = rgb(color), max = Math.max(...c), spread = max - Math.min(...c);
  return spread < 12 || spread / max < 0.06;
}

// Smooth noise in 0..1 that repeats every nx by ny cells, so the texture has no seams.
export function tilingNoise(nx, ny, seed) {
  let s = seed;
  const grid = Float32Array.from({ length: nx * ny }, () => (s = (s * 16807) % 2147483647) / 2147483647);
  const smooth = (t) => t * t * (3 - 2 * t);
  return (u, v) => {
    const x = (u - Math.floor(u)) * nx, y = (v - Math.floor(v)) * ny;
    const x0 = Math.floor(x) % nx, y0 = Math.floor(y) % ny, x1 = (x0 + 1) % nx, y1 = (y0 + 1) % ny;
    const fx = smooth(x - Math.floor(x)), fy = smooth(y - Math.floor(y));
    const a = grid[y0 * nx + x0], b = grid[y0 * nx + x1], c = grid[y1 * nx + x0], d = grid[y1 * nx + x1];
    return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
  };
}

// The grain runs along a board: upright on sides, doors and backs, sideways on shelves and drawers.
export const grainAxis = (kind) => (["side", "partition", "door", "back"].includes(kind) ? 1 : 0);

// Texture position in metres for a point on a board. axis: grain direction, normal: the axis the face looks along.
export function grainUV(point, axis, normal) {
  const others = [0, 1, 2].filter((i) => i !== normal);
  const along = normal === axis ? others[0] : axis;
  const across = others.find((i) => i !== along);
  return [point[along], point[across]];
}

// ---------- three.js parts ----------

export const TILE = [1.6, 0.8];  // metres covered by one texture, along and across the grain
const SIZE = [1024, 512];

const blank = () => Object.assign(document.createElement("canvas"), { width: SIZE[0], height: SIZE[1] });

// The grain itself is the same for every wood and slow to compute, so it is made once.
// Growth rings are bands bent by slow noise; fibres and pores are fine and long.
let grain;
function woodGrain() {
  if (grain) return grain;
  const [w, h] = SIZE, mixes = new Float32Array(w * h), lights = new Float32Array(w * h);
  const canvas = blank(), g = canvas.getContext("2d"), relief = g.createImageData(w, h);
  const bend = tilingNoise(2, 4, 17), wobble = tilingNoise(6, 18, 29), patch = tilingNoise(2, 6, 41);
  const fibre = tilingNoise(12, 256, 53), fine = tilingNoise(40, 512, 67), pore = tilingNoise(90, 340, 83);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = x / w, v = y / h, at = y * w + x, i = at * 4;
    const ring = (v * 14 + bend(u, v) * 2.6 + wobble(u, v) * 0.3) % 1;
    const late = Math.pow(ring, 3) * (1 - Math.pow(ring, 24));  // slow rise, sharp end: late wood
    const hole = Math.max(0, pore(u, v) - 0.74) * 2.6 * (0.35 + late);
    mixes[at] = Math.min(1, 0.1 + late * 0.24 + (fibre(u, v) - 0.5) * 0.3 + (fine(u, v) - 0.5) * 0.16 + hole * 0.6);
    lights[at] = 0.98 + (patch(u, v) - 0.5) * 0.14;
    const height = 200 - late * 45 - hole * 150 + (fine(u, v) - 0.5) * 40;
    relief.data[i] = relief.data[i + 1] = relief.data[i + 2] = height;
    relief.data[i + 3] = 255;
  }
  g.putImageData(relief, 0, 0);
  return (grain = { mixes, lights, canvas });
}

// Colour and relief of one board surface. The textures belong to the caller, which disposes them.
export function woodMaps(THREE, color, edge) {
  const base = rgb(color), dark = rgb(edge), { mixes, lights, canvas: relief } = woodGrain();
  const canvas = blank(), g = canvas.getContext("2d"), tone = g.createImageData(...SIZE);
  for (let at = 0; at < mixes.length; at++) {
    for (let k = 0; k < 3; k++) tone.data[at * 4 + k] = (base[k] + (dark[k] - base[k]) * mixes[at]) * lights[at];
    tone.data[at * 4 + 3] = 255;
  }
  g.putImageData(tone, 0, 0);
  return [canvas, relief].map((image, k) => {
    const texture = new THREE.CanvasTexture(image);
    if (!k) texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 8;
    return texture;
  });
}

// A board with slightly rounded edges, and texture coordinates in real size so the grain is never stretched.
// Every board starts at another place in the texture, as if it was cut from another part of the tree.
export function boardGeometry(THREE, w, h, d, { axis = 0, seed = 0, radius = 0.0025 } = {}) {
  const geometry = new THREE.BoxGeometry(w, h, d, 3, 3, 3);
  const half = [w / 2, h / 2, d / 2], r = Math.min(radius, Math.min(...half) * 0.6);
  const { position, normal, uv } = geometry.attributes;
  const shift = [(seed * 0.618) % 1, (seed * 0.381) % 1];
  for (let i = 0; i < position.count; i++) {
    const p = [position.getX(i), position.getY(i), position.getZ(i)];
    const face = [normal.getX(i), normal.getY(i), normal.getZ(i)].findIndex((n) => Math.abs(n) > 0.5);
    // The 3 by 3 grid of each face becomes one flat middle and a narrow rounded rim.
    const snapped = p.map((c, k) => Math.sign(c) * (Math.abs(c) > half[k] * 0.9 ? half[k] : half[k] - r));
    const inner = snapped.map((c, k) => Math.max(r - half[k], Math.min(half[k] - r, c)));
    const out = snapped.map((c, k) => c - inner[k]), length = Math.hypot(...out);
    const n = out.map((c) => c / length), q = inner.map((c, k) => c + n[k] * r);
    position.setXYZ(i, ...q);
    normal.setXYZ(i, ...n);
    const [along, across] = grainUV(q, axis, face);
    uv.setXY(i, along / TILE[0] + shift[0], across / TILE[1] + shift[1]);
  }
  // One range is enough: every face of a board has the same material.
  geometry.clearGroups();
  geometry.computeBoundingSphere();
  return geometry;
}

// What metal, mirrors and lacquer reflect: a simple furnished room with a window, one for the day and one for the evening.
export function buildReflections(THREE, renderer, evening) {
  const scene = new THREE.Scene(), pmrem = new THREE.PMREMGenerator(renderer);
  const add = (w, h, d, color, power, x, y, z) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
    mesh.position.set(x, y, z);
    scene.add(mesh);
  };
  const wall = evening ? 0.22 : 0.62;
  add(10, 5, 10, evening ? 0xc99a6c : 0xe2d6c2, wall, 0, 1, 0);
  add(10, 0.1, 10, 0x9a7650, wall, 0, -1.45, 0);
  add(10, 0.1, 10, 0xffffff, wall * 1.25, 0, 3.4, 0);
  if (evening) {
    add(0.5, 0.6, 0.5, 0xffb45e, 14, -3.2, 0.6, 2.4);
    add(1.4, 1.8, 0.1, 0xd07a58, 0.9, 3, 0.8, 4.8);
  } else {
    add(0.1, 2.4, 1.8, 0xeaf4ff, 5, 4.8, 0.9, 1.6);
    add(1.5, 2.2, 0.1, 0xeaf4ff, 1.5, -2.8, 0.9, 4.8);
  }
  add(2.4, 0.8, 0.9, 0xa89880, wall * 0.8, 1.4, -1, 4.2);
  add(0.9, 2, 0.4, 0x6b4a30, wall * 0.8, 4.4, -0.4, 1.2);
  const target = pmrem.fromScene(scene, 0.015);
  scene.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
  pmrem.dispose();
  return target.texture;
}

// Darkness that gathers at the rim of a compartment, deepest under the shelf above.
export function cornerTexture(THREE) {
  const n = 128, canvas = Object.assign(document.createElement("canvas"), { width: n, height: n });
  const g = canvas.getContext("2d"), image = g.createImageData(n, n), near = (t) => Math.exp(-t * 7);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = (x + 0.5) / n, v = (y + 0.5) / n;
    const light = (1 - 0.6 * near(u)) * (1 - 0.6 * near(1 - u)) * (1 - 0.95 * near(v)) * (1 - 0.4 * near(1 - v));
    image.data[(y * n + x) * 4 + 3] = (1 - light) * 255;
  }
  g.putImageData(image, 0, 0);
  return new THREE.CanvasTexture(canvas);
}
