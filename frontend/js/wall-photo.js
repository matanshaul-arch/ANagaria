import { api } from "./api.js";
import { esc, toast } from "./ui.js";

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
    const fields = [["width", "רוחב קיר ראשון"], ["height", "גובה"], ["depth", "עומק"]];
    container.innerHTML = `
      <label class="btn sm" for="wall-file">בחירת תמונת גומחה</label>
      <input id="wall-file" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" class="sr-only" ${busy ? "disabled" : ""}>
      ${file ? `<img class="wall-preview" src="${esc(url)}" alt="תמונת הגומחה שנבחרה">
        <p class="small">במצב רגיל התמונה נשלחת ל־Claude בלחיצה על ניתוח. במצב הדגמה מוחזרת הצעה קבועה.</p>
        <button class="btn sm" type="button" data-analyze ${busy ? "disabled" : ""}>${busy ? "מנתחת…" : "ניתוח התמונה"}</button>
        <button class="btn sm" type="button" data-clear ${busy ? "disabled" : ""}>הסרה</button>` : ""}
      ${proposal ? `<form class="photo-proposal">
        ${proposal.demo ? '<p role="status"><strong>מצב הדגמה · הצעה קבועה ללא ניתוח AI</strong></p>' : ""}
        <p><strong>המידות מתמונה הן הערכה בלבד.</strong> מדדו ואשרו אותן לפני שינוי העיצוב.</p>
        <p>${esc(proposal.reason)}</p>
        ${fields.map(([key, label]) => {
          const [lo, hi] = hooks.constraints()[key];
          return `<label>${label} בס״מ <input type="number" name="${key}_cm" step="0.1"
            min="${lo / 10}" max="${hi / 10}" required value="${esc(String(proposal.estimate[key + "_cm"] ?? ""))}"></label>`;
        }).join("")}
        <label>חומר מוצע <select name="material"><option value="">ללא שינוי</option>
          ${hooks.materials().map((m) => `<option value="${esc(m.code)}" ${m.code === proposal.material ? "selected" : ""}>${esc(m.name)}</option>`).join("")}
        </select></label>
        <button class="btn primary sm" ${busy ? "disabled" : ""}>אישור ושינוי העיצוב</button>
      </form>` : ""}
    `;
    container.querySelector("#wall-file").onchange = (e) => {
      const selected = e.target.files[0];
      if (!selected) return;
      if (selected.size > 15 * 1024 * 1024 || !/^image\/(jpeg|png|webp|heic|heif)$/i.test(selected.type)) {
        toast("בחרו תמונה עד 15MB בפורמט JPEG, PNG או WebP."); return;
      }
      clear(); file = selected; url = URL.createObjectURL(file); render();
    };
    const analyze = container.querySelector("[data-analyze]");
    if (analyze) analyze.onclick = analyzePhoto;
    const remove = container.querySelector("[data-clear]");
    if (remove) remove.onclick = () => { clear(); render(); };
    const form = container.querySelector("form");
    if (form) form.onsubmit = async (e) => {
      e.preventDefault();
      const values = Object.fromEntries(new FormData(form));
      for (const key of ["width_cm", "height_cm", "depth_cm"]) values[key] = Number(values[key]);
      busy = true;
      try {
        await hooks.beforeSend();
        await hooks.applyPhoto(values);
        clear();
      } catch (err) { toast(err.message || "העדכון נכשל."); }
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
    } catch (err) { toast(err.message || "לא ניתן לפתוח את התמונה. נסו JPEG או PNG."); }
    finally { busy = false; render(); }
  }
  return { mount(element) { container = element; render(); } };
}
