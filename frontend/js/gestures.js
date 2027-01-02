// Hand control (task 27). The camera picture is processed in this browser only: it is never sent or saved.
// The recognition library is downloaded only after the customer turns the camera on.
// The first part is pure logic (no DOM), so it can be tested with `node --test`.
import { HE } from "./strings.he.js";

const LIBRARY = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";
const MODEL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

const HOLD_MS = 1000;    // an open hand or a fist has to stay still this long
const STILL = 0.05;      // how far a "still" hand may drift, as a part of the picture
const JITTER = 0.006;    // smaller movements are camera noise; slow movements add up until they pass it
const STEP = 0.08;       // the most one frame may move the view
const JUMP = 0.15;       // further than this between frames is another hand or a wrong reading
const ARM_MS = 250;      // a hand that just appeared or changed pose does not move anything yet
const LOST_MS = 250;     // a hand missing for a moment is still the same hand
const STEADY = 3;        // frames a new pose needs before it counts
const TURN = 4, REACH = 3;
const EDGE = 0.18;       // the wand reaches the edges of the view before the hand reaches the edges of the picture

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0));
const REAIM = 0.15;      // after a choice the wand has to move this far before it can choose again

/** "pinch" | "fist" | "open" | "point" (index finger only) | "other", from the 21 hand landmarks. `aspect` is picture width over height. */
export function classify(points, aspect = 1, previous = null) {
  // Equal units on all axes. Depth (z) keeps a finger aimed at the camera from looking like a fist.
  const hand = points.map((p) => ({ x: p.x * aspect, y: p.y, z: (p.z ?? 0) * aspect }));
  const wrist = hand[0], size = dist(wrist, hand[9]) || 1e-6;
  const out = [[8, 6], [12, 10], [16, 14], [20, 18]].filter(([tip, joint]) => dist(hand[tip], wrist) > dist(hand[joint], wrist) * 1.15).length;
  const gap = dist(hand[4], hand[8]) / size;
  // A held pinch stays one until the fingers clearly part. A fist also has the thumb near the index, but folded in.
  if (previous === "pinch" && gap < 0.5) return "pinch";
  if (gap < 0.35 && dist(hand[8], wrist) > size && dist(hand[8], hand[5]) > size * 0.45) return "pinch";
  if (out === 0) return "fist";
  if (out === 1 && dist(hand[8], wrist) > dist(hand[6], wrist) * 1.15) return "point";
  return out === 4 ? "open" : "other";
}

/** Turns a stream of hands into actions. Call update(hand | null, milliseconds, aspect) for every camera frame. */
export function createTracker() {
  let pose, since, candidate, count, last, at, ref, anchor, fired, seen, tipAt;
  const reset = () => { pose = candidate = last = at = ref = anchor = tipAt = null; count = 0; fired = false; };
  reset();
  return {
    update(hand, now, aspect = 1) {
      if (pose && now - seen > LOST_MS) reset();
      if (!hand) return { pose: null, actions: [], progress: 0 };
      seen = now;
      const actions = [], read = classify(hand, aspect, pose);
      let changed = !pose;
      if (pose && read !== pose) {
        count = read === candidate ? count + 1 : 1;
        candidate = read;
        changed = count >= STEADY;
      } else candidate = null;

      // The picture is shown as a mirror, so left and right are swapped. The palm centre is steadier than a fingertip.
      const raw = { x: 1 - hand[9].x, y: hand[9].y };
      const jumped = !last || dist(raw, last) > JUMP;
      at = jumped ? raw : { x: (at.x + raw.x) / 2, y: (at.y + raw.y) / 2 };
      last = raw;
      if (changed) { pose = read; since = now; candidate = null; anchor = null; fired = false; }
      if (jumped) { since = now; anchor = null; }

      // The wand: where the index finger points, stretched over the whole view.
      let aim = null;
      if (pose === "point") {
        const stretch = (v) => Math.max(0, Math.min(1, (v - EDGE) / (1 - 2 * EDGE)));
        const tip = { x: stretch(1 - hand[8].x), y: stretch(hand[8].y) };
        tipAt = tipAt && !changed && !jumped ? { x: (tipAt.x + tip.x) / 2, y: (tipAt.y + tip.y) / 2 } : tip;
        aim = tipAt;
      } else tipAt = null;

      if (now - since < ARM_MS || pose === "fist" || pose === "point") ref = at;
      else {
        const axis = pose === "pinch" ? "y" : "x", moved = at[axis] - ref[axis];
        if (Math.abs(moved) > JITTER) {
          const step = Math.max(-STEP, Math.min(STEP, moved));
          actions.push(pose === "pinch" ? { type: "zoom", factor: Math.exp(step * REACH) } : { type: "rotate", yaw: -step * TURN });
          ref = at;
        }
      }

      let progress = 0;
      if (pose === "open" || pose === "fist") {
        if (!anchor || dist(anchor, at) > STILL) { anchor = { ...at, since: now }; fired = false; }
        progress = fired ? 0 : Math.min(1, (now - anchor.since) / HOLD_MS);
        if (progress === 1) { fired = true; actions.push({ type: pose === "open" ? "open" : "close" }); }
      }
      if (aim && now - since >= ARM_MS) {
        if (!anchor || dist(anchor, aim) > (fired ? REAIM : STILL)) { anchor = { ...aim, since: now }; fired = false; }
        progress = fired ? 0 : Math.min(1, (now - anchor.since) / HOLD_MS);
        if (progress === 1) { fired = true; actions.push({ type: "select", ...aim }); }
      }
      return { pose, actions, progress, aim, point: aim ?? { x: 1 - hand[8].x, y: hand[8].y } };
    },
  };
}

// ---------- camera and library ----------

const LINKS = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14],
               [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];

function drawHand(canvas, hand) {
  const g = canvas.getContext("2d"), { width: w, height: h } = canvas;
  g.clearRect(0, 0, w, h);
  if (!hand) return;
  g.strokeStyle = "#ffc94a";
  g.fillStyle = "#fffbe8";
  g.lineWidth = 2;
  LINKS.forEach(([a, b]) => { g.beginPath(); g.moveTo(hand[a].x * w, hand[a].y * h); g.lineTo(hand[b].x * w, hand[b].y * h); g.stroke(); });
  hand.forEach((p) => { g.beginPath(); g.arc(p.x * w, p.y * h, 3, 0, 7); g.fill(); });
}

async function loadLandmarker() {
  const { FilesetResolver, HandLandmarker } = await import(`${LIBRARY}/vision_bundle.mjs`);
  const files = await FilesetResolver.forVisionTasks(`${LIBRARY}/wasm`);
  const options = (delegate) => ({ baseOptions: { modelAssetPath: MODEL, delegate }, runningMode: "VIDEO", numHands: 1 });
  try { return await HandLandmarker.createFromOptions(files, options("GPU")); } catch { return HandLandmarker.createFromOptions(files, options("CPU")); }
}

/** hooks: status(text), failed(), frame({ pose, actions, progress, point }) */
export function createHandControl(video, canvas, hooks) {
  let run = null;  // a new object for every start, so a stop during loading is honoured

  function stop() {
    const ended = run;
    run = null;
    if (!ended) return;
    cancelAnimationFrame(ended.raf);
    ended.stream?.getTracks().forEach((t) => t.stop());
    ended.landmarker?.close();
    video.srcObject = null;
    drawHand(canvas, null);
  }

  function fail(text) {
    stop();
    hooks.status(text);
    hooks.failed();
  }

  async function start() {
    stop();
    const me = (run = {});
    try {
      hooks.status(HE.gestures1);
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: "user" }, audio: false });
      if (run !== me) return stream.getTracks().forEach((t) => t.stop());
      me.stream = stream;
      video.srcObject = stream;
      stream.getTracks().forEach((t) => { t.onended = () => { if (run === me) fail(HE.gestures2); }; });
      await video.play();
      hooks.status(HE.gestures3);
      const landmarker = await loadLandmarker();
      if (run !== me) return landmarker.close();
      me.landmarker = landmarker;
      hooks.status(HE.gestures4);
      const tracker = createTracker();
      let seen = -1;
      const tick = () => {
        if (run !== me) return;
        try {
          if (video.currentTime !== seen && video.videoWidth) {
          seen = video.currentTime;
          const now = performance.now(), hand = landmarker.detectForVideo(video, now).landmarks?.[0] ?? null;
          if (canvas.width !== video.videoWidth) [canvas.width, canvas.height] = [video.videoWidth, video.videoHeight];
          drawHand(canvas, hand);
          hooks.frame(tracker.update(hand, now, video.videoWidth / video.videoHeight));
          }
        } catch {
          return fail(HE.gestures5);
        }
        me.raf = requestAnimationFrame(tick);
      };
      tick();
    } catch (err) {
      if (run !== me) return;
      fail(err?.name === "NotAllowedError" ? HE.gestures6
        : err?.name === "NotFoundError" ? HE.gestures7
        : HE.gestures8);
    }
  }

  return { start, stop, get active() { return !!run; } };
}
