// Time machine (task 30): every saved version on a timeline. It only changes what is drawn, never the design.
import { announce, toast } from "./ui.js";
import { focusTool } from "./tools-menu.js";
import { HE } from "./strings.he.js";

const STEP_MS = 700;
const SOURCES = { create: HE.timemachine1, agent: HE.timemachine2, admin: HE.timemachine3, partner: HE.timemachine4 };
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.classList.contains("a11y-calm");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createTimeMachine({ viewer, load, before, render }) {
  const $ = (sel) => document.querySelector(sel);
  const button = $("#time-btn"), bar = $("#time-bar"), range = $("#time-range"), label = $("#time-label"), dust = $("#time-dust");
  const play = bar.querySelector("[data-play]"), video = bar.querySelector("[data-video]");
  let versions = null, opening = false, index = 0, timer = null, recorder = null, sparkles = true;

  // Editing controls stop responding while an older version is on screen.
  const lock = (on) => {
    [".panel", "#chat", "#head-actions", "#issues"].forEach((sel) => { $(sel).inert = on; });
    ["#build-btn", "#photo-btn", "#surprise-btn", "#walk-btn", "#reach-btn"].forEach((sel) => { $(sel).disabled = on; });
  };

  function show(next, speak = false) {
    index = next;
    const v = versions[index];
    range.value = String(index);
    const when = new Date(v.created_at).toLocaleString("he-IL", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
    label.textContent = `${HE.account7} ${v.version} · ${when}` + (SOURCES[v.source] ? ` · ${SOURCES[v.source]}` : "");
    range.setAttribute("aria-valuetext", label.textContent);
    render();
    if (sparkles && !calm()) { dust.hidden = false; dust.classList.remove("on"); void dust.offsetWidth; dust.classList.add("on"); }
    if (speak) announce(label.textContent);
  }

  function pause() {
    clearInterval(timer);
    timer = null;
    play.textContent = HE.timemachine5;
  }

  async function open() {
    if (opening) return;
    opening = true;
    lock(true);  // from the first moment, so nothing changes while the history is on its way
    let history;
    try {
      await before();  // the history includes an edit that is still on its way
      history = await load();
    } catch (err) {
      lock(false);
      return toast(err.message);
    } finally {
      opening = false;
    }
    if (viewer.assembling) viewer.skipAssembly();
    versions = history;
    range.max = String(versions.length - 1);
    play.hidden = calm();  // with reduced motion the timeline is moved by hand
    video.hidden = !window.MediaRecorder || !viewer.renderer.domElement.captureStream;
    bar.hidden = false;
    button.setAttribute("aria-expanded", "true");
    show(versions.length - 1, true);
    range.focus();
  }

  const release = (r) => r.stream.getTracks().forEach((track) => track.stop());
  const recording = (on) => { video.disabled = play.disabled = range.disabled = on; };

  function close() {
    pause();
    if (recorder) {  // leaving mid-recording throws the video away
      recorder.onstop = null;
      if (recorder.state === "recording") recorder.stop();
      release(recorder);
      recorder = null;
      recording(false);
    }
    versions = null;
    bar.hidden = dust.hidden = true;
    button.setAttribute("aria-expanded", "false");
    lock(false);
    render();
    focusTool(button);
  }

  function playFromStart() {
    if (timer) return pause();
    if (index === versions.length - 1) show(0);
    play.textContent = HE.timemachine6;
    timer = setInterval(() => {
      if (index >= versions.length - 1) { pause(); return announce(HE.timemachine7); }
      show(index + 1);
    }, STEP_MS);
  }

  // The video is recorded from the 3D canvas in the browser; nothing is uploaded.
  async function record() {
    pause();
    const type = ["video/mp4", "video/webm;codecs=vp9", "video/webm"].find((t) => MediaRecorder.isTypeSupported(t));
    const chunks = [], mine = recorder = new MediaRecorder(viewer.renderer.domElement.captureStream(30), type ? { mimeType: type } : {});
    mine.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    mine.onstop = () => {
      const blob = new Blob(chunks, { type: mine.mimeType });
      const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob),
        download: `wardrobe-history.${blob.type.includes("mp4") ? "mp4" : "webm"}` });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      release(mine);
      toast(HE.timemachine8);
    };
    const exit = bar.querySelector("[data-exit]");
    exit.focus();  // the pressed button is about to be disabled
    recording(true);
    announce(HE.timemachine9);
    try {
      show(0);
      mine.start();
      for (let i = 0; recorder === mine && i < versions.length; i++) {
        show(i);
        await wait(i === versions.length - 1 ? STEP_MS * 2 : STEP_MS);
      }
    } catch {
      toast(HE.timemachine10);
      mine.onstop = null;
    }
    if (recorder !== mine) return;  // closed meanwhile, and maybe a new recording has begun
    if (mine.state === "recording") mine.stop();
    recorder = null;
    recording(false);
    if (document.activeElement === exit) video.focus();
  }

  button.addEventListener("click", () => (versions ? close() : open()));
  range.addEventListener("input", () => { pause(); show(Number(range.value)); });
  play.addEventListener("click", playFromStart);
  video.addEventListener("click", record);
  bar.querySelector("[data-exit]").addEventListener("click", close);
  bar.querySelector("[data-dust]").addEventListener("click", (e) => {
    sparkles = !sparkles;
    e.currentTarget.setAttribute("aria-pressed", String(sparkles));
    if (!sparkles) dust.hidden = true;
  });
  // Capture phase: Escape that closes a dialog or the tour must not also leave the time machine.
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && versions && !document.querySelector(".modal-back, .tour-back")) close();
  }, true);

  return { data: () => versions?.[index].data ?? null, busy: () => opening || Boolean(versions) };
}
