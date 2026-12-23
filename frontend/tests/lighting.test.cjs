// Exercise the real viewer methods without starting WebGL or a backend.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function loadViewer(reduced) {
  const source = fs.readFileSync(path.join(__dirname, '../js/viewer3d.js'), 'utf8')
    .replace(/^import .*;\s*$/gm, '')
    .replace('export class Viewer', 'class Viewer');
  const context = vm.createContext({ matchMedia: () => reduced, THREE: {} });
  return vm.runInContext(`${source}\nViewer`, context);
}

function color() { return { value: null, setHex(value) { this.value = value; }, multiplyScalar(value) { this.strength = value; } }; }
function fixture(reduced = { matches: false }) {
  const Viewer = loadViewer(reduced);
  const viewer = Object.create(Viewer.prototype);
  Object.assign(viewer, { renderer: { shadowMap: {} }, lighting: true, doorT: 0, doorTarget: 0, mode: 'wood',
    lampStyle: { color: 'amber', shape: 'strip', size: 100, intensity: 80, position: 0, shadow: 40 },
    led: { color: color() }, glow: { color: color(), opacity: 0 }, lampShadow: { opacity: 0 }, lampPositions: new Map(),
    ledMeshes: ['strip', 'spots', 'wash', 'shadow'].map(lampType => ({ userData: { lampType, lampId: '0:0:1', baseX: 0, travel: 1 }, position: { x: 0 }, scale: { set() {}, setScalar() {} } })) });
  return viewer;
}

test('opening the door gradually increases the light', () => {
  const viewer = fixture();
  viewer._updateLighting();
  assert.equal(viewer.glow.opacity, 0);
  viewer.doorT = 0.5;
  viewer._updateLighting();
  const intermediate = viewer.glow.opacity;
  viewer.doorT = 1;
  viewer._updateLighting();
  assert.ok(intermediate > 0 && intermediate < viewer.glow.opacity);
});

test('reduced motion immediately places the door and light at their target', () => {
  const preference = { matches: true };
  const viewer = fixture(preference);
  let position;
  viewer.doors = [value => { position = value; }];
  viewer.setDoors(true);
  viewer._animateDoors(false);
  viewer._updateLighting();
  assert.equal(viewer.doorT, 1);
  assert.equal(position, 1);
  assert.ok(Math.abs(viewer.glow.opacity - 0.6) < 1e-9);
});

test('lighting, drawing mode and chosen lamp shape control visibility', () => {
  const viewer = fixture();
  viewer.doorT = 1;
  viewer.lampStyle = { color: 'ravenclaw', shape: 'spots', size: 150, intensity: 100, position: 50, shadow: 40 };
  viewer.lampPositions.set('0:0:1', 50);
  viewer._updateLighting();
  assert.equal(viewer.led.color.value, 0x60a7ff);
  assert.deepEqual(viewer.ledMeshes.map(mesh => mesh.visible), [false, true, true, true]);
  assert.equal(viewer.ledMeshes[1].position.x, 0.5);
  viewer.mode = 'lines';
  viewer._updateLighting();
  assert.ok(viewer.ledMeshes.every(mesh => !mesh.visible));
  viewer.mode = 'wood';
  viewer.lighting = false;
  viewer._updateLighting();
  assert.ok(viewer.ledMeshes.every(mesh => !mesh.visible));
});

test('moving one shelf lamp does not move another', () => {
  const viewer = fixture();
  const second = { userData: { lampType: 'strip', lampId: '0:0:2', baseX: 2, travel: 1 }, position: { x: 2 }, scale: { set() {}, setScalar() {} } };
  viewer.ledMeshes.push(second);
  viewer.setLampPosition('0:0:1', 50);
  assert.equal(viewer.ledMeshes[0].position.x, 0.5);
  assert.equal(second.position.x, 2);
});

test('only the selected lamp receives a visible selection marker', () => {
  const viewer = fixture();
  viewer.doorT = 1;
  const marker = id => ({ userData: { lampType: 'selection', lampId: id, baseX: 0, travel: 1 }, position: { x: 0 }, scale: { set() {}, setScalar() {} } });
  const first = marker('0:0:1'), second = marker('0:0:2');
  viewer.ledMeshes.push(first, second);
  viewer.setSelectedLamp('0:0:2');
  assert.equal(first.visible, false);
  assert.equal(second.visible, true);
  viewer.setLampPosition('0:0:2', 100);
  assert.equal(second.position.x, 1);
  assert.equal(first.position.x, 0);
});
