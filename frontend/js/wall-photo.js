import { api } from "./api.js";
import { esc, toast } from "./ui.js";
import { HE } from "./strings.he.js";

// The photo stays in memory until the customer explicitly requests analysis.
export function createWallPhoto(hooks) {
  let file = null, url = null, proposal = null, busy = false;
  let container;
  function clear() {
    if (url) URL.revokeObjectURL(url);
    file = url = proposal = null;
  }
  function render() {
    if (!container) return;
    const fields = [["width", HE.wallPhoto1], ["height", HE.panel11], ["depth", HE.panel12]];
    container.innerHTML = `
      <label class="btn sm" for="wall-file">${HE.wallPhoto13}</label>
      <input id="wall-file" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" class="sr-only" ${busy ? "disabled" : ""}>
      ${file ? `<img class="wall-preview" src="${esc(url)}" alt="${HE.wallPhoto4}">
        <p class="small">${HE.wallPhoto5}</p>
        <button class="btn sm" type="button" data-analyze ${busy ? "disabled" : ""}>${busy ? HE.wallPhoto2 : HE.wallPhoto3}</button>
        <button class="btn sm" type="button" data-clear ${busy ? "disabled" : ""}>${HE.catalog29}</button>` : ""}
      ${proposal ? `<form class="photo-proposal">
        ${proposal.demo ? `<p role="status"><strong>${HE.wallPhoto6}</strong></p>` : ""}
        <p><strong>${HE.wallPhoto8}</strong> ${HE.wallPhoto9}</p>
        <p>${esc(proposal.reason)}</p>
        ${fields.map(([key, label]) => {
          const [lo, hi] = hooks.constraints()[key];
          return `<label>${label} ${HE.wallPhoto7} <input type="number" name="${key}_cm" step="0.1"
            min="${lo / 10}" max="${hi / 10}" required value="${esc(String(proposal.estimate[key + "_cm"] ?? ""))}"></label>`;
        }).join("")}
        <label>${HE.wallPhoto10} <select name="material"><option value="">${HE.wallPhoto11}</option>
          ${hooks.materials().map((m) => `<option value="${esc(m.code)}" ${m.code === proposal.material ? "selected" : ""}>${esc(m.name)}</option>`).join("")}
        </select></label>
        <button class="btn primary sm" ${busy ? "disabled" : ""}>${HE.wallPhoto12}</button>
      </form>` : ""}
    `;
    container.querySelector("#wall-file").onchange = (e) => {
      const selected = e.target.files[0];
      if (!selected) return;
      if (selected.size > 15 * 1024 * 1024 || !/^image\/(jpeg|png|webp|heic|heif)$/i.test(selected.type)) {
        toast(HE.wallPhoto14); return;
      }
      clear(); file = selected; url = URL.createObjectURL(file); render();
    };
    const analyze = container.querySelector("[data-analyze]");
    if (analyze) analyze.onclick = analyzePhoto;
    const remove = container.querySelector("[data-clear]");
    if (remove) remove.onclick = () => { clear(); render(); };
    const form = container.querySelector("form");
    // The chat re-renders this form on every message: keep what the customer typed, not the first estimate.
    if (form) form.oninput = ({ target }) => {
      if (target.name === "material") proposal.material = target.value;
      else proposal.estimate[target.name] = target.value;
    };
    if (form) form.onsubmit = async (e) => {
      e.preventDefault();
      const values = Object.fromEntries(new FormData(form));
      for (const key of ["width_cm", "height_cm", "depth_cm"]) values[key] = Number(values[key]);
      busy = true;
      try {
        await hooks.beforeSend();
        await hooks.applyPhoto(values);
        clear();
      } catch (err) { toast(err.message || HE.wallPhoto15); }
      finally { busy = false; render(); }
    };
  }
  async function analyzePhoto() {
    if (!file || busy) return;
    busy = true; proposal = null; render();
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
      const encoded = canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
      await hooks.beforeSend();
      const conf = hooks.getConfig();
      proposal = await api("/agent/wall-photo", { method: "POST", configId: conf.id,
        body: { config_id: conf.id, image: encoded } });
    } catch (err) { toast(err.message || HE.wallPhoto16); }
    finally { busy = false; render(); }
  }
  return { mount(element) { container = element; render(); } };
}
