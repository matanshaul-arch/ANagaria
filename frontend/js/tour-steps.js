// Guided tour: content and pure logic (no DOM), so it can be unit-tested with node --test.
// Every string here is trusted, static text. Nothing from the server or the user goes through it.
import { HE } from "./strings.he.js";

export const TOUR_KEY = "tour";
export const TOUR_SEEN = "seen";

const ART = (inner) => `<svg viewBox="0 0 160 96" width="160" height="96" fill="none" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
const OAK = 'stroke="var(--oak)"', GR = 'stroke="var(--gr)"', INK = 'stroke="var(--ink)"';
const BODY = `<rect x="44" y="12" width="72" height="72" rx="4" ${OAK} fill="var(--sf)"/>`;

export const TOUR_STEPS = [
  { id: "intro", target: null, title: HE.tourSteps1,
    text: HE.tourSteps2,
    art: ART(`${BODY}<path d="M80 12v72M62 48h.01M98 48h.01" ${OAK}/><path d="M122 18l6 6 12-14" ${GR}/>`) },
  { id: "dims", target: '#stepper [data-step="1"]', title: HE.tourSteps3,
    text: HE.tourSteps4,
    art: ART(`${BODY}<path d="M44 94h72M44 90v8M116 90v8M130 12v72M126 12h8M126 84h8" ${GR}/>`) },
  { id: "interior", target: '#stepper [data-step="2"]', title: HE.tourSteps5,
    text: HE.tourSteps6,
    art: ART(`${BODY}<path d="M80 12v72M50 36h24M50 58h24M86 30h24M86 66h24" ${OAK}/><path d="M86 26h24" ${GR}/>`) },
  { id: "exterior", target: '#stepper [data-step="3"]', title: HE.tourSteps7,
    text: HE.tourSteps8,
    art: ART(`${BODY}<path d="M80 12v72" ${OAK}/><path d="M72 42v12M88 42v12" ${GR} stroke-width="4"/>`) },
  { id: "view3d", target: ".stage", title: HE.tourSteps9,
    text: HE.tourSteps10,
    art: ART(`<path d="M50 34l30-14 30 14v36l-30 14-30-14z M50 34l30 14 30-14 M80 48v36" ${OAK} fill="var(--sf)"/><path d="M124 20c10 6 14 16 8 26M132 46l-1-9 8 3" ${GR}/>`) },
  { id: "noa", target: "#chat", title: HE.tourSteps11,
    text: HE.tourSteps12,
    art: ART(`<rect x="22" y="14" width="78" height="30" rx="8" ${OAK} fill="var(--sf)"/><rect x="60" y="52" width="78" height="30" rx="8" ${GR} fill="var(--sf)"/><path d="M36 26h50M36 34h30M74 64h50M74 72h30" ${INK}/>`) },
  { id: "price", target: "#price", title: HE.tourSteps13,
    text: HE.tourSteps14,
    art: ART(`<path d="M30 48l30-30h56v24l-30 30H60z" ${OAK} fill="var(--sf)"/><circle cx="48" cy="40" r="3" ${OAK}/><path d="M92 36h-12a7 7 0 000 14h10a7 7 0 010 14H78M86 30v40" ${GR}/>`) },
  { id: "order", target: '#stepper [data-step="4"]', title: HE.tourSteps15,
    text: HE.tourSteps16,
    art: ART(`<rect x="44" y="14" width="72" height="72" rx="6" ${OAK} fill="var(--sf)"/><path d="M62 10h36v10H62zM60 40l8 8 14-16M60 66h40" ${GR}/>`) },
  { id: "done", target: null, title: HE.tourSteps17,
    text: HE.tourSteps18,
    art: ART(`${BODY}<path d="M80 12v72" ${OAK}/><path d="M66 48h-.01M94 48h.01" ${GR} stroke-width="5"/>`) },
];

/** True when the visitor has not finished or skipped the tour on this browser. Storage may throw or be missing. */
export function shouldAutoOpen(storage) {
  if (!storage) return false;
  try { return storage.getItem(TOUR_KEY) !== TOUR_SEEN; } catch { return false; }
}

export function markSeen(storage) {
  try { storage?.setItem(TOUR_KEY, TOUR_SEEN); } catch { /* private mode: the tour just opens again next time */ }
}

/** Next index for a step in direction dir (+1 or -1), or null when the tour ends (past the last step). Never goes below 0. */
export function move(index, dir, count) {
  const next = index + dir;
  if (next < 0) return 0;
  return next >= count ? null : next;
}

export const progressLabel = (index, count) => `${HE.tourSteps19} ${index + 1} ${HE.catalog34} ${count}`;
