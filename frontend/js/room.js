// A calm, realistic bedroom behind the wardrobe: oak plank floor, plaster wall with a skirting board,
// a rug and a soft contact shadow. Original artwork drawn in code. It is scenery only, so it is never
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
    g.fillStyle = `rgba(${rand() > 0.5 ? "255,255,255" : "120,100,80"},${0.03 + rand() * 0.05})`;
    g.fillRect(rand() * w, rand() * h, 1 + rand() * 3, 1 + rand() * 3);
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

export function buildRoom(THREE) {
  const group = new THREE.Group();

  const floorMat = new THREE.MeshStandardMaterial({ map: canvasTexture(THREE, 1024, 1024, (g) => planks(g, 1024), [17, 9]), roughness: 0.6 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(24, 12), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, -0.012, 5.98);

  const wallMat = new THREE.MeshStandardMaterial({ map: canvasTexture(THREE, 1024, 256, plaster), roughness: 1 });
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(24, 5), wallMat);
  wall.position.set(0, 2.49, -0.03);

  const skirtMat = new THREE.MeshStandardMaterial({ color: 0xf5f1e8, roughness: 0.7 });
  const skirting = new THREE.Mesh(new THREE.BoxGeometry(24, 0.09, 0.025), skirtMat);
  skirting.position.set(0, 0.045, -0.0175);

  const rugMat = new THREE.MeshStandardMaterial({ map: canvasTexture(THREE, 512, 340, rug), roughness: 1 });
  const rugMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), rugMat);
  rugMesh.rotation.x = -Math.PI / 2;

  const contact = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: canvasTexture(THREE, 256, 256, (g) => soft(g, 256)), transparent: true, depthWrite: false }));
  contact.rotation.x = -Math.PI / 2;

  group.add(floor, wall, skirting, rugMesh, contact);
  const tinted = [floorMat, wallMat, skirtMat, rugMat];

  return {
    group,
    // Place the rug and shadow under the wardrobe's footprint (a THREE.Box3 of the design).
    fit(box) {
      const width = box.max.x - box.min.x, depth = box.max.z - box.min.z, cx = (box.min.x + box.max.x) / 2;
      rugMesh.scale.set(Math.max(1.6, width * 0.85), 1.5, 1);
      rugMesh.position.set(cx, 0.002, box.max.z + 0.55);
      contact.scale.set(width * 1.2, depth * 2.0 + 0.4, 1);
      contact.position.set(cx, 0.004, box.min.z + depth / 2 + 0.05);
    },
    // Evening: the same room, dimmer, so the cabinet lighting is what you see.
    setNight(on) {
      for (const material of tinted) material.color.setScalar(on ? 0.42 : 1);
    },
    // Daylight colours for the shared lights.
    light: { sky: 0xfff4e6, ground: 0xc9b99f, ambient: 1.35, sun: 0xffe9cf, sunPower: 1.8 },
  };
}
