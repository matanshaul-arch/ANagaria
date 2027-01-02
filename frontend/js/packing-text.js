// Task 24: the words of the packing suggestion. Pure functions, no DOM.
import { HE } from "./strings.he.js";

export const MAX_ITEMS = 200;
export const ITEMS = {  // label, one, many
  dress: [HE.packingText1, HE.packingText2, HE.packingText1],
  shirt: [HE.packingText3, HE.packingText4, HE.packingText3],
  trousers: [HE.packingText5, HE.packingText6, HE.packingText7],
  sweater: [HE.packingText8, HE.packingText9, HE.packingText8],
  shoes: [HE.packingText10, HE.packingText11, HE.packingText12],
};

/** { sweater: 6, shoes: 1 } → "6 סוודרים וזוג נעליים אחד" */
export function listItems(items) {
  const parts = Object.keys(ITEMS).filter((k) => items[k] > 0).map((k) => (items[k] === 1 ? ITEMS[k][1] : `${items[k]} ${ITEMS[k][2]}`));
  if (parts.length < 2) return parts.join("");
  const last = parts.pop();
  return `${parts.join(", ")} ${HE.packingText13}${/^\d/.test(last) ? "־" : ""}${last}`;
}

/** What the customer needs to know first: whether everything has a place. */
export function verdict({ fit, left, rails, ops }) {
  if (fit === "partial") {
    const why = !rails && ["dress", "shirt", "trousers"].some((k) => left[k]) ? HE.packingText14 : "";
    return `${HE.packingText15} ${listItems(left)}.${why}`;
  }
  const same = ops.length ? "" : HE.packingText16;
  return (fit === "tight" ? HE.packingText17 : HE.packingText18) + same;
}
