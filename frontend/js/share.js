import { he } from "./strings.he.js";
import { elevationSVG, priceLines, specRows, specTable } from "./ui.js";

const status = document.querySelector("#share-status");
const base = (window.APP_CONFIG && window.APP_CONFIG.apiUrl) || "";
const token = location.hash.slice(1);

async function load() {
  if (!token) throw new Error((he("share_js_0341")));
  // Share credentials never enter a query string or an authorization header.
  const response = await fetch(base + "/api/v1/shared-designs/read", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }), referrerPolicy: "no-referrer",
  });
  if (!response.ok) throw new Error((he("share_js_0342")));
  const shared = await response.json();
  const stage = document.querySelector("#share-stage");
  stage.innerHTML = elevationSVG(shared.data, { width: 360 });
  document.querySelector("#share-spec").innerHTML = specTable(specRows(shared.data));
  const quote = shared.quote;
  document.querySelector("#share-price").innerHTML = quote.available
    ? priceLines(quote) : ("<p>"+he("share_js_0343")+"</p>");
  status.textContent = (he("account_js_0007")) + shared.version + (he("share_js_0344")) +
    new Date(shared.expires * 1000).toLocaleDateString("he-IL");
  document.querySelector("#share-content").hidden = false;
  // The elevation remains available if WebGL or the 3D module is unavailable.
  try {
    const optionsResponse = await fetch(base + "/api/v1/catalog/options", { referrerPolicy: "no-referrer" });
    if (!optionsResponse.ok) return;
    const options = await optionsResponse.json();
    document.querySelector("#share-spec").innerHTML = specTable(specRows(shared.data,
      Object.fromEntries(options.materials.map(m => [m.code, m.name]))));
    const { Viewer } = await import("./viewer3d.js");
    stage.replaceChildren();
    const viewer = new Viewer(stage, { onCellClick: () => {} });
    viewer.setMaterials(options.materials);
    viewer.update(shared.data, options.constraints, { doorsOpen: false });
    viewer.describe(specRows(shared.data, Object.fromEntries(options.materials.map(m => [m.code, m.name])))
      .map(([key, value]) => `${key}: ${value}`).join(". "));
    if (shared.data.doors !== "none") {
      const doors = document.querySelector("#share-doors");
      let open = false;
      doors.hidden = false;
      doors.onclick = () => {
        open = !open;
        viewer.setDoors(open);
        doors.textContent = open ? (he("share_js_0345")) : (he("share_js_0346"));
      };
    }
  } catch {
    stage.innerHTML = elevationSVG(shared.data, { width: 360 });
  }
}

load().catch(error => { status.textContent = error.message || (he("share_js_0347")); });
