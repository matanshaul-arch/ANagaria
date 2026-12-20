// Decorative "enchanted hall" behind the wardrobe: stone wall, arched night-sky windows and floating candles.
// Original artwork drawn in code. It is scenery only, so it is never measured, exported or clicked.

function canvasTexture(THREE, width, height, paint) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext("2d"), width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function stones(g, width, height, row, block, base) {
  g.fillStyle = "#2a2521";
  g.fillRect(0, 0, width, height);
  for (let y = 0, r = 0; y < height; y += row, r++) {
    for (let x = -(r % 2) * (block / 2), i = 0; x < width; x += block, i++) {
      const shade = ((r * 31 + i * 17) % 13) - 6;
      g.fillStyle = `hsl(${base[0]} ${base[1]}% ${base[2] + shade}%)`;
      g.fillRect(x + 2, y + 2, block - 4, row - 4);
    }
  }
}

// One window, in wall pixels: a pointed arch from the sill up, filled with stars and lead bars.
function arch(g, cx, bottom, width, height) {
  const left = cx - width / 2, right = cx + width / 2, spring = bottom - height + width * 0.8;
  const outline = () => {
    g.beginPath();
    g.moveTo(left, bottom);
    g.lineTo(left, spring);
    g.quadraticCurveTo(left, bottom - height + width * 0.15, cx, bottom - height);
    g.quadraticCurveTo(right, bottom - height + width * 0.15, right, spring);
    g.lineTo(right, bottom);
    g.closePath();
  };
  outline();
  const sky = g.createLinearGradient(0, bottom - height, 0, bottom);
  sky.addColorStop(0, "#0b1230");
  sky.addColorStop(1, "#33477a");
  g.fillStyle = sky;
  g.fill();
  g.save();
  g.clip();
  g.fillStyle = "#fff3cf";
  for (let i = 0; i < 60; i++) {
    g.globalAlpha = 0.35 + (i % 5) * 0.13;
    g.fillRect(left + ((i * 73 + cx) % width), bottom - height + ((i * 151) % height), 2 + (i % 3 === 0), 2 + (i % 3 === 0));
  }
  g.globalAlpha = 1;
  g.strokeStyle = "#1b1612";
  g.lineWidth = 6;
  for (const x of [cx - width / 6, cx + width / 6]) g.strokeRect(x, bottom - height, 0, height);
  for (let y = bottom - 90; y > bottom - height; y -= 90) g.strokeRect(left, y, width, 0);
  g.restore();
  outline();
  g.strokeStyle = "#8d7a5e";
  g.lineWidth = 16;
  g.stroke();
}

export function buildBackdrop(THREE) {
  const group = new THREE.Group();
  const plane = (w, h, map) => new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map }));

  // 16 x 7 metres at 128 px per metre.
  const wall = plane(16, 7, canvasTexture(THREE, 2048, 896, (g, w, h) => {
    stones(g, w, h, 46, 110, [30, 11, 25]);
    for (const x of [-4.6, -2.3, 0, 2.3, 4.6]) arch(g, w / 2 + x * 128, h - 120, 150, x === 0 ? 560 : 480);
  }));
  wall.position.set(0, 3.49, -0.7);

  const floor = plane(16, 10, canvasTexture(THREE, 1024, 640, (g, w, h) => stones(g, w, h, 80, 80, [28, 10, 30])));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, -0.012, 4.3);
  group.add(wall, floor);

  const column = new THREE.MeshStandardMaterial({ color: 0x6f6355, roughness: 0.95 });
  for (const x of [-5.75, -3.45, -1.15, 1.15, 3.45, 5.75]) {
    for (const [radius, height, y] of [[0.11, 5, 2.5], [0.17, 0.18, 0.09], [0.16, 0.14, 4.2]]) {
      const part = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, 12), column);
      part.position.set(x, y, -0.62);
      group.add(part);
    }
  }

  const wax = new THREE.MeshBasicMaterial({ color: 0xf1e6c8 });
  const flame = new THREE.MeshBasicMaterial({ color: 0xffc15a });
  const halo = new THREE.SpriteMaterial({ map: canvasTexture(THREE, 64, 64, (g) => {
    const light = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    light.addColorStop(0, "rgba(255,196,96,0.8)");
    light.addColorStop(1, "rgba(255,196,96,0)");
    g.fillStyle = light;
    g.fillRect(0, 0, 64, 64);
  }), depthWrite: false });
  const stick = new THREE.CylinderGeometry(0.018, 0.018, 0.16, 8);
  const drop = new THREE.SphereGeometry(0.018, 8, 8);
  const candles = [];
  for (let i = 0; i < 26; i++) {
    const candle = new THREE.Group();
    const body = new THREE.Mesh(stick, wax), fire = new THREE.Mesh(drop, flame), glow = new THREE.Sprite(halo);
    fire.position.y = 0.11;
    fire.scale.y = 1.8;
    glow.position.y = 0.11;
    glow.scale.setScalar(0.24);
    candle.add(body, fire, glow);
    // Spread above the tallest wardrobe (2.8 m), behind its front, so nothing hides the design.
    const height = 2.95 + ((i * 7) % 10) * 0.11;
    candle.position.set(-3.6 + ((i * 11) % 26) * 0.29, height, -0.45 + ((i * 5) % 7) * 0.07);
    candle.userData.float = { height, phase: i * 1.7 };
    candles.push(candle);
    group.add(candle);
  }

  return {
    group,
    float(now) {
      for (const candle of candles) {
        const { height, phase } = candle.userData.float;
        candle.position.y = height + Math.sin(now * 0.0011 + phase) * 0.06;
      }
    },
  };
}
