// "שמירת תמונה" (TASKS #5): a shareable card with the 3D render, the dimensions and the price.
// The card always uses the light palette so it looks the same in WhatsApp whatever theme the device is in.
import { cm, LABELS, money } from "./ui.js";
import { HE } from "./strings.he.js";

const SIZE = 1600;  // square, and no larger than WhatsApp's own resize, so it is not recompressed twice
const HEAD = 150, FOOT = 270;
const C = { bg: "#faf8f5", sf: "#f6f3ee", ink: "#1f1d1a", mut: "#665f55", ln: "#e6e0d6", gr: "#2f5d50", oak: "#c8955a", bad: "#b8322a" };

// Builds the card lines from the server's view. The price is shown only as the server quoted it, never as 0.
export function cardText(view, materials = {}) {
  const d = view.data, q = view.quote;
  const dims = `${d.walls.map((w) => cm(w.width)).join(" + ")} × ${cm(d.height)} × ${cm(d.depth)}`;
  const doors = LABELS.doors[d.doors] + (d.mirror && d.doors !== "none" ? HE.shareImage1 : "");
  return {
    title: d.category === "walkin" ? HE.shareImage2 : HE.shareImage3,
    dims,
    details: [materials[d.material] || d.material, doors].filter(Boolean).join(" · "),
    price: q?.available && q.total > 0 ? money(q.total, q.currency) : null,  // never "₪0" (CLAUDE.md)
    example: Boolean(q?.example),
  };
}

function logo(g, x, y, s) {
  g.save();
  g.translate(x, y);
  g.scale(s, s);
  g.lineWidth = 2;
  g.strokeStyle = C.ink;
  g.strokeRect(4, 3, 20, 22);
  g.beginPath(); g.moveTo(14, 3); g.lineTo(14, 25); g.stroke();
  g.strokeStyle = C.oak;
  g.beginPath(); g.moveTo(11, 12); g.lineTo(11, 16); g.moveTo(17, 12); g.lineTo(17, 16); g.stroke();
  g.restore();
}

export async function renderCard(viewer, view, materials) {
  await Promise.all(["700 64px Heebo", "500 40px Heebo", "600 28px Heebo"].map((f) => document.fonts.load(f).catch(() => null)));
  const t = cardText(view, materials);
  const out = document.createElement("canvas");
  out.width = out.height = SIZE;
  const g = out.getContext("2d");
  g.direction = "rtl";
  g.textBaseline = "middle";
  const pad = 70, right = SIZE - pad;

  g.fillStyle = C.bg;
  g.fillRect(0, 0, SIZE, SIZE);
  g.drawImage(viewer.snapshot(SIZE, SIZE - HEAD - FOOT, { background: C.bg, ink: C.gr }), 0, HEAD);

  // Header: brand on the right (RTL start), title on the left.
  logo(g, right - 56, HEAD / 2 - 28, 2);
  g.fillStyle = C.ink;
  g.textAlign = "right";
  g.font = "700 48px Heebo, sans-serif";
  g.fillText(HE.shareImage4, right - 76, HEAD / 2);
  g.textAlign = "left";
  g.fillStyle = C.mut;
  g.font = "500 34px Heebo, sans-serif";
  g.fillText(t.title, pad, HEAD / 2);

  // Footer: dimensions and details on the right, price on the left.
  const top = SIZE - FOOT;
  g.fillStyle = C.sf;
  g.fillRect(0, top, SIZE, FOOT);
  g.fillStyle = C.ln;
  g.fillRect(0, top, SIZE, 2);
  g.textAlign = "right";
  g.fillStyle = C.mut;
  g.font = "500 30px Heebo, sans-serif";
  g.fillText(HE.shareImage5, right, top + 62);
  g.fillStyle = C.ink;
  g.font = "700 56px Heebo, sans-serif";
  // Canvas ignores bidi isolates, so the unit (RTL) and the numbers (LTR, W × H × D) are drawn separately.
  // Numbers line up under the RTL caption: width on the right, depth on the left, unit last. Canvas ignores bidi
  // isolates, so the numbers are laid out left to right in reverse and drawn separately from the unit.
  const visual = t.dims.split(" × ").reverse().map((part) => part.split(" + ").reverse().join(" + ")).join(" × ");
  g.direction = "ltr";
  g.textAlign = "right";
  g.fillText(visual, right, top + 125);
  const numbers = g.measureText(`${visual} `).width;
  g.direction = "rtl";
  g.fillText(HE.apprentice2, right - numbers, top + 125);
  g.fillStyle = C.mut;
  g.font = "500 32px Heebo, sans-serif";
  g.fillText(t.details, right, top + 188);

  g.textAlign = "left";
  if (t.price) {
    g.fillStyle = C.mut;
    g.font = "500 30px Heebo, sans-serif";
    g.fillText(t.example ? HE.shareImage6 : HE.shareImage7, pad, top + 62);
    g.fillStyle = C.gr;
    g.font = "700 72px Heebo, sans-serif";
    g.fillText(t.price, pad, top + 130);
  } else {
    g.fillStyle = C.bad;
    g.font = "600 36px Heebo, sans-serif";
    g.fillText(HE.shareImage8, pad, top + 125);
  }
  g.fillStyle = C.mut;
  g.font = "400 24px Heebo, sans-serif";
  g.textAlign = "center";
  g.fillText(HE.shareImage9, SIZE / 2, SIZE - 32);
  return out;
}

// One click: on a phone, open the share sheet (WhatsApp is one tap away); elsewhere, download the PNG.
export async function saveImage(viewer, view, materials) {
  const canvas = await renderCard(viewer, view, materials);
  const blob = await new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error(HE.shareImage10))), "image/png"));
  const name = `hanagaria-${view.id}.png`;
  const file = new File([blob], name, { type: "image/png" });
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: HE.shareImage11 });
      return "shared";
    } catch (err) {
      if (err.name === "AbortError") return "cancelled";
    }
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return "downloaded";
}
