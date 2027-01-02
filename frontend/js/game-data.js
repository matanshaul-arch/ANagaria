// Sample wardrobes only, never a customer's order. The sizes follow the cut list rules
// (18 mm panels); backs and drawer boxes are cut from other sheets and are left out.
// Each row: name, length, width (mm), quantity.
import { HE } from "./strings.he.js";
export const LEVELS = [
  { id: "small", name: HE.gameData1, note: "80 × 90", boards: 2, parts: [
    [HE.gameData2, 900, 395, 2], [HE.gameData3, 764, 395, 2], [HE.gameData4, 764, 395, 3]] },
  { id: "hang", name: HE.gameData5, note: "120 × 200", boards: 4, parts: [
    [HE.gameData2, 2000, 595, 2], [HE.gameData3, 1164, 595, 2], [HE.gameData6, 1964, 595, 1], [HE.gameData4, 573, 595, 4]] },
  { id: "drawers", name: HE.gameData7, note: "120 × 200", boards: 4, parts: [
    [HE.gameData2, 2000, 495, 2], [HE.gameData3, 1164, 495, 2], [HE.gameData6, 1964, 495, 1], [HE.gameData4, 573, 495, 6],
    [HE.gameData8, 573, 200, 8]] },
];

export const expand = (level) => level.parts
  .flatMap(([name, w, h, qty]) => Array.from({ length: qty }, () => ({ name, w, h })))
  .map((part, id) => ({ ...part, id }));
