// A realistic room around the wardrobe, in three moods: daylight, a warm evening and Christmas.
// Oak plank floor, plaster wall, window, armchair and a plant, floor lamp or fir tree beside the wardrobe. Original artwork drawn in code. It is scenery only, so it is never
// measured, exported or clicked, and it follows the wardrobe's size through fit().

function canvasTexture(THREE, width, height, paint, repeat) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext("2d"), width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  if (repeat) {
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(...repeat);
  }
  return texture;
}

// Repeatable "random": the same room every time, so screenshots and tests stay stable.
function seeded(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

// One 1.4 m square of boards, each 14 cm wide with staggered joints and a little grain.
function planks(g, size) {
  const rand = seeded(7);
  const rows = 10, row = size / rows;
  for (let r = 0; r < rows; r++) {
    const joint = rand() * size;
    for (const [x, w] of [[joint - size, size], [joint, size]]) {
      const light = 62 + (rand() - 0.5) * 9;
      g.fillStyle = `hsl(${32 + (rand() - 0.5) * 4} ${26 + rand() * 8}% ${light + 3}%)`;
      g.fillRect(x, r * row, w, row);
      g.strokeStyle = `hsla(28 35% ${light - 16}% / 0.35)`;
      g.lineWidth = 1;
      for (let k = 0; k < 7; k++) {
        const y = r * row + 6 + rand() * (row - 12);
        g.beginPath();
        g.moveTo(x, y);
        g.bezierCurveTo(x + w * 0.3, y + rand() * 6 - 3, x + w * 0.6, y + rand() * 6 - 3, x + w, y);
        g.stroke();
      }
      g.fillStyle = "hsla(26 30% 22% / 0.55)";
      g.fillRect(x, r * row, w, 2);
      g.fillRect(x, r * row, 2, row);
    }
  }
}

function plaster(g, w, h) {
  const rand = seeded(11);
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, "#d9d0c0");
  sky.addColorStop(0.55, "#ebe4d6");
  sky.addColorStop(1, "#e2d9c8");
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = `rgba(${rand() > 0.5 ? "255,255,255" : "120,100,80"},${0.02 + rand() * 0.025})`;
    g.fillRect(rand() * w, rand() * h, 1, 1 + rand());
  }
}

function rug(g, w, h) {
  g.fillStyle = "#b9b2a1";
  g.fillRect(0, 0, w, h);
  g.strokeStyle = "#8d8676";
  g.lineWidth = 10;
  g.strokeRect(18, 18, w - 36, h - 36);
  g.strokeStyle = "#cfc8b6";
  g.lineWidth = 4;
  g.strokeRect(40, 40, w - 80, h - 80);
  const rand = seeded(5);
  for (let i = 0; i < 1800; i++) {
    g.fillStyle = `rgba(${rand() > 0.5 ? "255,255,255" : "90,80,60"},0.06)`;
    g.fillRect(rand() * w, rand() * h, 2, 2);
  }
}

function soft(g, size) {
  const shade = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  shade.addColorStop(0, "rgba(20,14,8,0.75)");
  shade.addColorStop(0.6, "rgba(20,14,8,0.32)");
  shade.addColorStop(1, "rgba(20,14,8,0)");
  g.fillStyle = shade;
  g.fillRect(0, 0, size, size);
}

// Lights per mood. "lamp" is a real light standing in the room, so it also falls on the wardrobe.
const MOODS = {
  day: { sky: 0xfff4e6, ground: 0xc9b99f, ambient: 1.35, sun: 0xffe9cf, sunPower: 1.8 },
  warm: { sky: 0xffdcb4, ground: 0x7a5638, ambient: 0.85, sun: 0xffb873, sunPower: 0.8, lamp: { color: 0xffa64d, power: 5, y: 1.55 } },
  christmas: { sky: 0xffe2c4, ground: 0x6d4a38, ambient: 0.8, sun: 0xffc48a, sunPower: 0.75, lamp: { color: 0xffb45e, power: 4, y: 1.2 } },
};

function view(g, w, h, mood) {
  const sky = g.createLinearGradient(0, 0, 0, h);
  const stops = { day: ["#a9cde8", "#eaf3f6"], warm: ["#2c3560", "#e08a55"], christmas: ["#0d1836", "#3a4f7d"] }[mood];
  sky.addColorStop(0, stops[0]);
  sky.addColorStop(0.75, stops[1]);
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  const rand = seeded(23);
  if (mood === "christmas") {
    g.fillStyle = "#fff6da";
    for (let i = 0; i < 40; i++) g.fillRect(rand() * w, rand() * h * 0.55, 2, 2);
  }
  for (const [y, tone] of [[0.72, { day: "#9db79a", warm: "#5a4152", christmas: "#8fa3c4" }], [0.82, { day: "#7a9c74", warm: "#3b2c3c", christmas: "#dfe8f5" }]]) {
    g.fillStyle = tone[mood];
    g.beginPath();
    g.moveTo(0, h);
    for (let x = 0; x <= w; x += 8) g.lineTo(x, h * y + Math.sin(x * 0.018 + y * 20) * h * 0.03);
    g.lineTo(w, h);
    g.fill();
  }
}

function starShape(THREE, outer, inner) {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? inner : outer, a = Math.PI / 2 + (i * Math.PI) / 5;
    shape[i ? "lineTo" : "moveTo"](Math.cos(a) * r, Math.sin(a) * r);
  }
  shape.closePath();
  return shape;
}

export function buildRoom(THREE) {
  const group = new THREE.Group();
  const standard = (color, roughness = 0.8, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness, ...extra });
  const add = (parent, geometry, material, x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };
  const cylinder = (top, bottom, height) => new THREE.CylinderGeometry(top, bottom, height, 24);

  // ---- shell ----
  const floorMat = standard(0xffffff, 0.6, { map: canvasTexture(THREE, 1024, 1024, (g) => planks(g, 1024), [17, 9]) });
  const floor = add(group, new THREE.PlaneGeometry(24, 12), floorMat, 0, -0.012, 5.98);
  floor.rotation.x = -Math.PI / 2;
  const wallMat = standard(0xffffff, 1, { map: canvasTexture(THREE, 1024, 256, plaster) });
  const wall = add(group, new THREE.PlaneGeometry(24, 9), wallMat, 0, 4.48, -0.03);
  const skirtMat = standard(0xf5f1e8, 0.7);
  add(group, new THREE.BoxGeometry(24, 0.11, 0.025), skirtMat, 0, 0.035, -0.0175);
  const rugMat = standard(0xffffff, 1, { map: canvasTexture(THREE, 512, 340, rug) });
  const rugMesh = add(group, new THREE.PlaneGeometry(1, 1), rugMat);
  rugMesh.rotation.x = -Math.PI / 2;
  floor.castShadow = wall.castShadow = rugMesh.castShadow = false;
  const contact = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: canvasTexture(THREE, 256, 256, (g) => soft(g, 256)), transparent: true, depthWrite: false, opacity: 0.6 }));
  contact.rotation.x = -Math.PI / 2;
  group.add(contact);

  // ---- furniture: left and right of the wardrobe, and a strand on the wall above it ----
  const furniture = new THREE.Group();
  const left = new THREE.Group(), right = new THREE.Group(), above = new THREE.Group();
  furniture.add(left, right, above);
  group.add(furniture);
  const lamp = new THREE.PointLight(0xffffff, 0, 7, 2);
  left.add(lamp);

  const glowMap = canvasTexture(THREE, 64, 64, (g) => {
    const light = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    light.addColorStop(0, "rgba(255,255,255,1)");
    light.addColorStop(0.18, "rgba(255,255,255,0.75)");
    light.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = light;
    g.fillRect(0, 0, 64, 64);
  });
  const twinkles = [];
  // Small glowing bulbs. One draw call however many there are.
  const bulbs = (parent, points, colors, size) => {
    const geometry = new THREE.BufferGeometry();
    const base = points.map((_, i) => new THREE.Color(colors[i % colors.length]));
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(points.flat(), 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(base.flatMap((c) => [c.r, c.g, c.b]), 3));
    const mesh = new THREE.Points(geometry, new THREE.PointsMaterial({ size, map: glowMap, vertexColors: true, transparent: true,
      depthWrite: false, blending: THREE.AdditiveBlending }));
    parent.add(mesh);
    twinkles.push({ color: geometry.attributes.color, base, parent });
    return mesh;
  };
  // Fir needles: thin cones, each pointing along its own direction.
  const needles = (parent, list, color) => {
    const mesh = new THREE.InstancedMesh(new THREE.ConeGeometry(0.02, 1, 5), standard(0xffffff, 0.95), list.length);
    const up = new THREE.Vector3(0, 1, 0), tint = new THREE.Color(), rand = seeded(31);
    list.forEach(({ at, along, length, thick = 1 }, i) => {
      const dir = new THREE.Vector3(...along).normalize();
      const matrix = new THREE.Matrix4().compose(new THREE.Vector3(...at).addScaledVector(dir, length / 2),
        new THREE.Quaternion().setFromUnitVectors(up, dir), new THREE.Vector3(thick, length, thick));
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, tint.setHex(color).multiplyScalar(0.7 + rand() * 0.6));
    });
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
  };

  function armchair() {
    const chair = new THREE.Group(), fabric = standard(0x7d8c7a, 1), wood = standard(0x8a5a34, 0.6);
    const cushion = (w, h, d, x, y, z, material = fabric) => {
      const r = Math.min(0.05, h / 3, d / 3), shape = new THREE.Shape();
      const a = w / 2 - r, b = h / 2 - r;
      shape.moveTo(-a, -b); shape.lineTo(a, -b); shape.lineTo(a, b); shape.lineTo(-a, b); shape.closePath();
      const geometry = new THREE.ExtrudeGeometry(shape, { depth: d - 2 * r, bevelSize: r, bevelThickness: r, bevelSegments: 4 });
      geometry.translate(0, 0, -(d - 2 * r) / 2);
      return add(chair, geometry, material, x, y, z);
    };
    cushion(0.72, 0.2, 0.66, 0, 0.32, 0);
    cushion(0.54, 0.12, 0.56, 0, 0.46, 0.04);
    cushion(0.72, 0.62, 0.16, 0, 0.64, -0.27).rotation.x = -0.14;
    for (const x of [-0.34, 0.34]) cushion(0.13, 0.38, 0.62, x, 0.45, 0);
    cushion(0.34, 0.32, 0.12, 0.05, 0.66, -0.1, standard(0xd8b98a, 1)).rotation.x = -0.25;
    for (const x of [-0.29, 0.29]) for (const z of [-0.25, 0.25]) add(chair, cylinder(0.02, 0.014, 0.23), wood, x, 0.11, z);
    chair.rotation.y = -0.45;
    return chair;
  }

  function windowOn(mood) {
    const win = new THREE.Group(), frame = standard(0xf7f3ea, 0.6);
    const w = 0.9, h = 1.25;
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: canvasTexture(THREE, 360, 500, (g, cw, ch) => view(g, cw, ch, mood)) }));
    win.add(glass);
    for (const x of [-w / 2, 0, w / 2]) add(win, new THREE.BoxGeometry(x ? 0.06 : 0.03, h + 0.06, 0.05), frame, x, 0, 0.02);
    for (const y of [-h / 2, 0.12, h / 2]) add(win, new THREE.BoxGeometry(w + 0.06, y === 0.12 ? 0.03 : 0.06, 0.05), frame, 0, y, 0.02);
    add(win, new THREE.BoxGeometry(w + 0.2, 0.04, 0.16), frame, 0, -h / 2 - 0.04, 0.06);
    const cloth = standard(mood === "christmas" ? 0x9c2f2b : 0xe9dcc4, 1, { side: THREE.DoubleSide });
    for (const side of [-1, 1]) {
      const geometry = new THREE.PlaneGeometry(0.26, 1.95, 32, 1), at = geometry.attributes.position;
      for (let i = 0; i < at.count; i++) at.setZ(i, Math.sin(at.getX(i) * 95) * 0.022);
      geometry.computeVertexNormals();
      add(win, geometry, cloth, side * (w / 2 + 0.08), -0.18, 0.09);
    }
    const rod = add(win, cylinder(0.012, 0.012, w + 0.55), standard(0x8a6a3c, 0.4, { metalness: 0.6 }), 0, 0.8, 0.09);
    rod.rotation.z = Math.PI / 2;
    win.position.set(0, 1.55, 0);
    if (mood === "christmas") {
      const rand = seeded(41), flakes = Array.from({ length: 46 }, () => [(rand() - 0.5) * w * 0.94, (rand() - 0.5) * h, 0.006]);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(flakes.flat(), 3));
      win.add(new THREE.Points(geometry, new THREE.PointsMaterial({ size: 0.032, map: glowMap, transparent: true, depthWrite: false })));
      win.userData.snow = { at: geometry.attributes.position, flakes, h };
    }
    return win;
  }

  function plant() {
    const pot = new THREE.Group();
    add(pot, cylinder(0.17, 0.12, 0.3), standard(0xb9785a, 0.9), 0, 0.15, 0);
    const leafShape = new THREE.Shape();
    leafShape.moveTo(0, 0);
    leafShape.quadraticCurveTo(0.09, 0.22, 0, 0.5);
    leafShape.quadraticCurveTo(-0.09, 0.22, 0, 0);
    const leaf = new THREE.ShapeGeometry(leafShape, 10), at = leaf.attributes.position;
    for (let i = 0; i < at.count; i++) at.setZ(i, -1.1 * at.getY(i) ** 2);
    leaf.computeVertexNormals();
    const green = [standard(0x4f7a4a, 0.7, { side: THREE.DoubleSide }), standard(0x6b9560, 0.7, { side: THREE.DoubleSide })];
    const rand = seeded(17);
    for (let i = 0; i < 22; i++) {
      const blade = add(pot, leaf, green[i % 2], 0, 0.28 + (i % 5) * 0.09, 0);
      blade.rotation.set(-0.35 - rand() * 0.55, i * 2.4, 0, "YXZ");
      blade.scale.setScalar(0.85 + rand() * 0.7);
    }
    return pot;
  }

  function floorLamp() {
    const set = new THREE.Group(), brass = standard(0xa9854b, 0.35, { metalness: 0.75 });
    add(set, cylinder(0.15, 0.16, 0.025), brass, 0, 0.012, 0);
    add(set, cylinder(0.012, 0.012, 1.45), brass, 0, 0.74, 0);
    const shade = add(set, new THREE.CylinderGeometry(0.14, 0.22, 0.28, 32, 1, true),
      standard(0xffe2b4, 1, { emissive: 0xffa24a, emissiveIntensity: 0.85, side: THREE.DoubleSide }), 0, 1.52, 0);
    shade.castShadow = false;
    const wax = standard(0xf4ead2, 0.7, { emissive: 0xffa24a, emissiveIntensity: 0.18 }), flames = [];
    for (const [x, z, h] of [[0.32, 0.25, 0.26], [0.2, 0.36, 0.17], [0.4, 0.42, 0.11]]) {
      add(set, cylinder(0.042, 0.042, h), wax, x, h / 2, z);
      flames.push([x, h + 0.03, z]);
    }
    bulbs(set, flames, [0xffb24d], 0.2);
    return set;
  }

  function tree() {
    const fir = new THREE.Group(), rand = seeded(13), list = [], lights = [], baubles = [];
    const height = 1.75, foot = 0.3, radius = (t) => 0.54 * Math.pow(1 - t, 0.85) + 0.03;
    for (let i = 0; i < 900; i++) {
      const t = Math.pow(i / 900, 1.25), a = i * 2.39996, r = radius(t) * (0.35 + 0.65 * rand());
      const y = foot + t * height;
      list.push({ at: [Math.cos(a) * r * 0.45, y + 0.05, Math.sin(a) * r * 0.45], along: [Math.cos(a), -0.32 + t * 0.7, Math.sin(a)], length: r * 0.75 + 0.05, thick: 1.25 });
    }
    needles(fir, list, 0x2f6b3f);
    for (let i = 0; i < 95; i++) {
      const t = i / 95, a = i * 0.62, r = radius(t) * 0.95;
      lights.push([Math.cos(a) * r, foot + 0.02 + t * height, Math.sin(a) * r]);
    }
    bulbs(fir, lights, [0xffd27a, 0xffd27a, 0xff6a55, 0xffd27a, 0x7fc8ff], 0.1);
    for (let i = 0; i < 34; i++) {
      const t = 0.03 + (i / 34) * 0.85, a = i * 2.39996 + 0.4, r = radius(t) * 0.93;
      baubles.push([Math.cos(a) * r, foot - 0.03 + t * height, Math.sin(a) * r]);
    }
    const ball = new THREE.SphereGeometry(0.036, 16, 12);
    const paints = [standard(0xc0302c, 0.25, { metalness: 0.35 }), standard(0xd9a441, 0.25, { metalness: 0.6 }), standard(0xf0ece2, 0.3, { metalness: 0.2 })];
    baubles.forEach((p, i) => add(fir, ball, paints[i % 3], ...p));
    const star = add(fir, new THREE.ExtrudeGeometry(starShape(THREE, 0.11, 0.045), { depth: 0.02, bevelEnabled: false }),
      standard(0xffd56b, 0.3, { emissive: 0xffb52e, emissiveIntensity: 0.8 }), 0, foot + height + 0.1, -0.01);
    star.castShadow = false;
    add(fir, cylinder(0.05, 0.06, 0.3), standard(0x5d3d26, 0.9), 0, 0.2, 0);
    add(fir, cylinder(0.17, 0.13, 0.2), standard(0xb08a5a, 0.9), 0, 0.1, 0);
    const gift = (w, h, d, x, z, turn, paper, ribbon) => {
      const box = new THREE.Group(), band = standard(ribbon, 0.5);
      add(box, new THREE.BoxGeometry(w, h, d), standard(paper, 0.7), 0, h / 2, 0);
      add(box, new THREE.BoxGeometry(w * 0.16, h + 0.004, d + 0.004), band, 0, h / 2, 0);
      add(box, new THREE.BoxGeometry(w + 0.004, h + 0.004, d * 0.16), band, 0, h / 2, 0);
      for (const side of [-1, 1]) {
        const loop = add(box, new THREE.TorusGeometry(0.032, 0.009, 8, 20), band, side * 0.032, h + 0.022, 0);
        loop.rotation.set(1.1, 0, side * 0.4);
      }
      box.position.set(x, 0, z);
      box.rotation.y = turn;
      fir.add(box);
    };
    gift(0.26, 0.2, 0.24, -0.22, 0.5, 0.3, 0xb3322d, 0xf0d9a0);
    gift(0.22, 0.13, 0.2, 0.16, 0.6, -0.35, 0x2f5d50, 0xe7c26a);
    gift(0.17, 0.22, 0.17, 0.4, 0.38, 0.6, 0xf1e8d6, 0xb3322d);
    return fir;
  }

  // Swags drawn one metre wide per swag; fit() stretches nothing, it rebuilds for the wardrobe's width.
  function strand(width, mood) {
    const line = new THREE.Group(), swags = Math.max(2, Math.round(width / 0.9)), points = [], green = [], rand = seeded(29);
    const steps = swags * 26;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps, s = (t * swags) % 1, x = (t - 0.5) * width, y = -0.17 * 4 * s * (1 - s);
      if (mood === "christmas") for (let k = 0; k < 7; k++) {
        const a = rand() * Math.PI * 2;
        green.push({ at: [x, y, 0], along: [0.5 - rand(), Math.cos(a), Math.abs(Math.sin(a)) * 0.8 + 0.1], length: 0.05 + rand() * 0.05, thick: 0.55 });
      }
      if (i % (mood === "christmas" ? 4 : 3) === 0) points.push([x, y - 0.01, 0.06]);
    }
    if (green.length) needles(line, green, 0x2f6b3f);
    else line.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points.map((p) => new THREE.Vector3(...p))), new THREE.LineBasicMaterial({ color: 0x6b5236 })));
    bulbs(line, points, mood === "christmas" ? [0xffd27a, 0xff6a55, 0xffd27a, 0x8fd08a] : [0xffc062], 0.13);
    return line;
  }

  const BUILD = { day: plant, warm: floorLamp, christmas: tree };
  const sets = {};   // built the first time a mood is chosen
  let mood = "day", span = null, strands = {};
  const chair = armchair();
  chair.position.set(0.05, 0, 0.62);
  right.add(chair);

  function show() {
    if (!sets[mood]) {
      const prop = BUILD[mood](), win = windowOn(mood);
      left.add(prop);
      right.add(win);
      sets[mood] = { prop, win };
    }
    for (const [name, set] of Object.entries(sets)) set.prop.visible = set.win.visible = name === mood;
    if (span && mood !== "day" && !strands[mood]) above.add(strands[mood] = strand(span, mood));
    for (const [name, line] of Object.entries(strands)) line.visible = name === mood;
    const light = MOODS[mood].lamp;
    lamp.intensity = light ? light.power : 0;
    if (light) {
      lamp.color.setHex(light.color);
      lamp.position.set(0.1, light.y, 0.45);
    }
  }
  show();

  return {
    group,
    // Place everything around the wardrobe: { width, height, depth, wing } in metres, its left back corner at 0,0,0.
    // wing is how far the side walls of a walk-in reach forward (0 for a straight wardrobe).
    fit({ width, height, depth, wing = 0 }) {
      const cx = width / 2;
      rugMesh.scale.set(Math.max(1.6, width * 0.85), 1.5, 1);
      rugMesh.position.set(cx + (wing ? depth / 2 : 0), 0.002, depth + Math.max(0.75, wing / 2));
      contact.scale.set(width * 1.2, depth * 2 + 0.4, 1);
      contact.position.set(cx, 0.004, depth / 2 + 0.05);
      left.position.set(-0.8, 0, 0.5 + wing);
      right.position.set(width + 0.85, 0, -0.025);
      above.position.set(cx, height + 0.5, 0);
      const wanted = width + 0.3;
      if (span !== wanted) {
        span = wanted;
        for (const line of Object.values(strands)) {
          line.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
          above.remove(line);
        }
        for (let i = twinkles.length - 1; i >= 0; i--) if (Object.values(strands).includes(twinkles[i].parent)) twinkles.splice(i, 1);
        strands = {};
        show();
      }
    },
    setMood(name) { mood = MOODS[name] ? name : "day"; show(); },
    // An empty room while the wardrobe is taken apart, so the parts have space.
    setFurniture(on) { furniture.visible = on; rugMesh.visible = contact.visible = on; },
    // Parts are shown in plain daylight, so they are easy to tell apart in every mood.
    get light() { return furniture.visible ? MOODS[mood] : MOODS.day; },
    float(now) {
      if (!furniture.visible) return;
      for (const { color, base, parent } of twinkles) {
        if (!parent.visible) continue;
        base.forEach((c, i) => {
          const k = 0.72 + 0.28 * Math.sin(now * 0.0016 + i * 2.3);
          color.setXYZ(i, c.r * k, c.g * k, c.b * k);
        });
        color.needsUpdate = true;
      }
      const snow = sets.christmas?.win.visible && sets.christmas.win.userData.snow;
      if (snow) {
        snow.flakes.forEach(([x, y], i) => {
          const fall = (((y + snow.h / 2 - now * 0.00006 * (1 + (i % 4) * 0.25)) % snow.h) + snow.h) % snow.h;
          snow.at.setXY(i, x + Math.sin(now * 0.0008 + i) * 0.012, fall - snow.h / 2);
        });
        snow.at.needsUpdate = true;
      }
    },
  };
}
