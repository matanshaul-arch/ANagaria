// The hand-control panel (task 27): consent, mirrored preview, what was recognised and a golden wand trail.
import { createHandControl } from "./gestures.js";
import { announce } from "./ui.js";
import { focusTool } from "./tools-menu.js";
import { createWand } from "./wand.js";
import { HE } from "./strings.he.js";

const NAMES = { open: HE.handPanel1, fist: HE.handPanel2, pinch: HE.handPanel3, point: HE.handPanel4, other: HE.handPanel5 };
const DONE = { open: HE.handPanel6, close: HE.handPanel7 };
const TRAIL = 26;
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.classList.contains("a11y-calm");

/** hooks: viewer(), data(), rotate(yaw), zoom(factor), doors(open), fit() */
export function setupHandPanel(button, panel, stage, hooks) {
  const $ = (s) => panel.querySelector(s);
  const status = $("[data-status]"), ask = $("[data-ask]"), live = $("[data-live]"), bar = $("progress");
  let trail = [];
  // The canvases exist only while the panel is open, so the 3D view stays the only canvas otherwise.
  const overlay = document.createElement("canvas"), trailCanvas = document.createElement("canvas");
  overlay.setAttribute("aria-hidden", "true");
  trailCanvas.setAttribute("aria-hidden", "true");
  trailCanvas.className = "wand-trail";

  let wand = null;

  function drawTrail(point, wanding) {
    const { clientWidth: w, clientHeight: h } = trailCanvas, g = trailCanvas.getContext("2d");
    if (trailCanvas.width !== w || trailCanvas.height !== h) [trailCanvas.width, trailCanvas.height] = [w, h];
    g.clearRect(0, 0, w, h);
    // With motion turned off there is no trail, but the tip of the wand must still be seen.
    trail = point && (!calm() || wanding) ? [...trail, point].slice(calm() ? -1 : -TRAIL) : trail.slice(1);
    trail.forEach((p, i) => {
      const k = (i + 1) / trail.length;
      g.fillStyle = `rgba(255, 196, 64, ${k * 0.85})`;
      g.shadowColor = "#e0a52b";
      g.shadowBlur = 16 * k;
      g.beginPath();
      g.arc(p.x * w, p.y * h, 2 + 7 * k, 0, 7);
      g.fill();
    });
  }

  const control = createHandControl($("video"), overlay, {
    status(text) { status.textContent = text; announce(text); },
    failed() { wand?.clear(); $("[data-stop]").textContent = HE.designer46; },
    frame({ pose, actions, progress, point, aim }) {
      drawTrail(point, !!aim);
      wand ??= hooks.viewer() && createWand(hooks.viewer(), stage, { data: hooks.data, announce, onSelect: () => hooks.doors(true) });
      wand?.aim(aim);
      bar.value = progress;
      let text = pose ? NAMES[pose] : HE.gestures4;
      for (const a of actions) {
        if (a.type === "rotate") hooks.rotate(a.yaw);
        else if (a.type === "zoom") hooks.zoom(a.factor);
        else if (a.type === "select") wand?.select(a);
        else {
          if (a.type === "close" && wand?.selected) { wand.clear(); hooks.fit(); }  // a fist also puts the wand away
          hooks.doors(a.type === "open");
          announce(DONE[a.type]);
        }
      }
      if (status.textContent !== text) status.textContent = text;
    },
  });

  function close() {
    control.stop();
    wand?.clear();
    wand = null;
    trail = [];
    overlay.remove();
    trailCanvas.remove();
    panel.hidden = true;
    button.setAttribute("aria-expanded", "false");
  }

  button.addEventListener("click", () => {
    if (!panel.hidden) return close();
    panel.hidden = false;
    ask.hidden = false;
    live.hidden = true;
    status.textContent = "";
    button.setAttribute("aria-expanded", "true");
    $("[data-start]").focus();
  });
  $("[data-start]").addEventListener("click", () => {
    ask.hidden = true;
    live.hidden = false;
    $(".hands-view").append(overlay);
    stage.append(trailCanvas);
    $("[data-stop]").focus();
    $("[data-stop]").textContent = HE.handPanel8;
    control.start();
  });
  panel.querySelectorAll("[data-close], [data-stop]").forEach((b) => b.addEventListener("click", () => { close(); focusTool(button); }));
  // Escape belongs to whatever has the focus: a dialog, the tour or a field keeps it.
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || panel.hidden || !(e.target === document.body || e.target === stage || e.target === button || panel.contains(e.target))) return;
    close();
    focusTool(button);
  });
  // The camera never stays on in a tab nobody is looking at.
  document.addEventListener("visibilitychange", () => { if (document.hidden && control.active) close(); });
  addEventListener("pagehide", close);
}
