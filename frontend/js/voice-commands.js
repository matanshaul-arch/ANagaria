// "Closet, open!" (task 26): spoken or typed view commands. Pure logic, no DOM, so it can be tested with `node --test`.
// Only a whole sentence is a command: "תפתח דלתות" runs here, "תפתח דלתות הזזה" is a design request for Noa.
import { HE } from "./strings.he.js";

const verbs = (...forms) => (objects) => forms.flatMap((verb) => objects.map((o) => (o ? `${verb} ${o}` : verb)));
const DOORS = [HE.catalog5, HE.voiceCommands1, HE.voiceCommands2, HE.voiceCommands3, HE.panel8];
const SELF = ["", HE.voiceCommands3];

export const COMMANDS = [
  { id: "open", reply: HE.voiceCommands4, phrases: [...verbs(HE.voiceCommands5, HE.voiceCommands6, HE.voiceCommands7, HE.voiceCommands8, HE.voiceCommands9, HE.voiceCommands10)(DOORS), HE.voiceCommands11, HE.voiceCommands12] },
  { id: "close", reply: HE.voiceCommands13, phrases: [...verbs(HE.voiceCommands14, HE.voiceCommands15, HE.voiceCommands16, HE.voiceCommands17, HE.voiceCommands18, HE.voiceCommands19)(DOORS), HE.voiceCommands20, HE.voiceCommands21] },
  { id: "rotate", reply: HE.voiceCommands22, phrases: [...verbs(HE.voiceCommands23, HE.voiceCommands24, HE.voiceCommands25, HE.voiceCommands26, HE.voiceCommands27, HE.voiceCommands28, HE.voiceCommands29)(SELF), HE.nesting21] },
  { id: "zoomIn", reply: HE.voiceCommands30, phrases: [...verbs(HE.voiceCommands31, HE.voiceCommands32, HE.voiceCommands33, HE.voiceCommands34, HE.voiceCommands35, HE.voiceCommands36)(SELF), HE.voiceCommands37, HE.voiceCommands38, HE.voiceCommands39] },
  { id: "zoomOut", reply: HE.voiceCommands40, phrases: [...verbs(HE.voiceCommands41, HE.voiceCommands42, HE.voiceCommands43, HE.voiceCommands44, HE.voiceCommands45, HE.voiceCommands46)(SELF), HE.voiceCommands47, HE.voiceCommands48, HE.voiceCommands49] },
  { id: "night", reply: HE.voiceCommands50, phrases: [HE.daylight4, HE.voiceCommands51, HE.voiceCommands52, HE.voiceCommands53, HE.voiceCommands54, HE.voiceCommands55, HE.voiceCommands56] },
  { id: "day", reply: HE.voiceCommands57, phrases: [HE.voiceCommands58, HE.voiceCommands59, HE.voiceCommands60, HE.voiceCommands61, HE.voiceCommands62, HE.voiceCommands63, HE.voiceCommands64] },
  { id: "fit", reply: HE.voiceCommands65, phrases: [...verbs(HE.voiceCommands66, HE.voiceCommands67, HE.voiceCommands68, HE.voiceCommands69)(SELF), HE.voiceCommands70, HE.voiceCommands71, HE.voiceCommands72] },
  { id: "show", reply: HE.voiceCommands73, phrases: [HE.voiceCommands74, HE.voiceCommands75, HE.voiceCommands76, HE.voiceCommands77, HE.voiceCommands78, HE.voiceCommands79, HE.voiceCommands80, HE.voiceCommands81, HE.voiceCommands82] },
  { id: "stop", reply: HE.voiceCommands83, phrases: [HE.timemachine6, HE.voiceCommands84, HE.voiceCommands85, HE.voiceCommands86, HE.voiceCommands87] },
];

/** Drops vowel marks, punctuation and politeness words around the command. */
export function normalize(text) {
  const words = String(text).replace(/[֑-ׇ]/g, "").replace(/[.,!?;:"'״׳…-]/g, " ").split(/\s+/).filter(Boolean);
  const polite = new Set([HE.chat12, HE.voiceCommands88, HE.voiceCommands89]);
  while (words.length && polite.has(words[0])) words.shift();
  while (words.length && polite.has(words.at(-1))) words.pop();
  return words.join(" ");
}

const LOOKUP = new Map(COMMANDS.flatMap((c) => c.phrases.map((p) => [p, c])));

/** The command the whole sentence means, or null. */
export const parseCommand = (text) => LOOKUP.get(normalize(text)) ?? null;
