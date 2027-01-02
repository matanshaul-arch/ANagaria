// WebXR coordinates and the designer's geometry both use metres.
import * as THREE from "three";

export async function startRoomPlacement(model, report) {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType("local");
  renderer.setSize(window.innerWidth, window.innerHeight);
  Object.assign(renderer.domElement.style, {
    position: "fixed", inset: "0", width: "100%", height: "100%", zIndex: "10000"
  });
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7a66, 2));
  const light = new THREE.DirectionalLight(0xffffff, 2);
  light.position.set(2, 4, 3);
  scene.add(light);
  // Put the model's bottom at the detected floor, without changing its scale.
  const bounds = new THREE.Box3().setFromObject(model);
  if (bounds.isEmpty()) { renderer.dispose(); throw new Error("Empty model"); }
  const center = bounds.getCenter(new THREE.Vector3());
  const holder = new THREE.Group();
  model.position.sub(new THREE.Vector3(center.x, bounds.min.y, center.z));
  holder.add(model);
  holder.visible = false;
  scene.add(holder);
  const marker = new THREE.Mesh(new THREE.RingGeometry(0.12, 0.15, 32),
    new THREE.MeshBasicMaterial({ color: 0x79dfae, side: THREE.DoubleSide }));
  marker.rotation.x = -Math.PI / 2;
  marker.matrixAutoUpdate = false;
  marker.visible = false;
  scene.add(marker);
  let session, source, ended = false;
  const cleanup = () => {
    if (ended) return;
    ended = true;
    source?.cancel();
    renderer.setAnimationLoop(null);
    renderer.domElement.remove();
    marker.geometry.dispose();
    marker.material.dispose();
    renderer.dispose();
    report("ההצבה הסתיימה.");
  };
  try {
    session = await navigator.xr.requestSession("immersive-ar", { requiredFeatures: ["hit-test"] });
    session.addEventListener("end", cleanup, { once: true });
    const viewerSpace = await session.requestReferenceSpace("viewer");
    const localSpace = await session.requestReferenceSpace("local");
    source = await session.requestHitTestSource({ space: viewerSpace });
    session.addEventListener("select", () => {
      if (!marker.visible) return;
      holder.position.setFromMatrixPosition(marker.matrix);
      holder.visible = true;
    });
    document.body.append(renderer.domElement);
    await renderer.xr.setSession(session);
    report("כוונו לרצפה ולחצו להצבת הארון. לסיום השתמשו בכפתור היציאה של הדפדפן.");
    renderer.setAnimationLoop((time, frame) => {
      if (frame && source) {
        const hit = frame.getHitTestResults(source)[0];
        const pose = hit?.getPose(localSpace);
        // The local Y axis of the hit pose points along the surface normal.
        const m = pose && new THREE.Matrix4().fromArray(pose.transform.matrix);
        marker.visible = Boolean(m && m.elements[5] > 0.85);
        if (marker.visible) marker.matrix.copy(m);
      }
      renderer.render(scene, camera);
    });
    await new Promise((resolve) => {
      if (ended) resolve();
      else session.addEventListener("end", resolve, { once: true });
    });
  } catch (error) {
    if (session && !ended) await session.end().catch(() => {});
    cleanup();
    throw error;
  }
}
