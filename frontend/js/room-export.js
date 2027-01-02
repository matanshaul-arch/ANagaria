// "See it in my room" (task 2): GLB and USDZ downloads, Quick Look on iPhone and WebXR placement elsewhere.
import { startRoomPlacement } from "./room-placement.js";
import { toast } from "./ui.js";
import { HE } from "./strings.he.js";

const $ = (sel) => document.querySelector(sel);
const dispose = (model) => model?.traverse((part) => { if (part.isMesh) part.material.dispose(); });

async function usdz(model) {
  const { USDZExporter } = await import("three/addons/exporters/USDZExporter.js");
  return new Blob([await new USDZExporter().parseAsync(model)], { type: "model/vnd.usdz+zip" });
}

async function glb(model) {
  const { GLTFExporter } = await import("three/addons/exporters/GLTFExporter.js");
  return new Blob([await new GLTFExporter().parseAsync(model, { binary: true })], { type: "model/gltf-binary" });
}

/** getViewer() → the 3D viewer, ready() → resolves once pending edits have reached the model. */
export function setupRoomExport({ getViewer, ready }) {
  async function withModel(button, work, failed) {
    if (!getViewer()) return;
    button.disabled = true;
    let model;
    try {
      await ready();
      getViewer().skipAssembly();  // the finished wardrobe, not parts still falling into place
      model = getViewer().exportModel();
      await work(model);
    } catch (err) {
      failed();
      console.error("Wardrobe export failed", err);
    } finally {
      dispose(model);
      button.disabled = false;
    }
  }

  for (const [format, make] of [["glb", glb], ["usdz", usdz]]) {
    $(`#export-${format}`).addEventListener("click", (e) => withModel(e.currentTarget, async (model) => {
      const url = URL.createObjectURL(await make(model));
      const link = Object.assign(document.createElement("a"), { href: url, download: `wardrobe.${format}` });
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }, () => toast(HE.roomExport1)));
  }

  const status = $("#ar-status"), quickLook = $("#ar-quicklook");
  let quickLookUrl, made, current;
  $("#ar-start").addEventListener("click", (e) => withModel(e.currentTarget, async (model) => {
    if (quickLookUrl) URL.revokeObjectURL(quickLookUrl);
    quickLook.hidden = true;
    if (document.createElement("a").relList.supports?.("ar")) {
      quickLookUrl = URL.createObjectURL(await usdz(model));
      quickLook.href = `${quickLookUrl}#allowsContentScaling=0`;
      quickLook.hidden = false;
      made = current;
      status.textContent = HE.roomExport2;
    } else if (await navigator.xr?.isSessionSupported("immersive-ar")) {
      await startRoomPlacement(model, (message) => { status.textContent = message; });  // owns the model until the session ends
    } else {
      status.textContent = HE.roomExport3;
    }
  }, () => { status.textContent = HE.roomExport4; }));

  return {
    /** Called on every render: a Quick Look file of an earlier design must not stay on offer. */
    forget(version) {
      current = version;
      if (quickLook.hidden || made === version) return;
      quickLook.hidden = true;
      status.textContent = "";
    },
  };
}
