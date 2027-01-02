// "A day in ten seconds" (task 20): what the light looks like at a given hour. Pure functions, no Three.js and no DOM.
// An illustration, not astronomy: no city and no date. Noon is exactly the regular lighting of the designer.
import { HE } from "./strings.he.js";

export const DAY_START = 6, DAY_END = 22, NOON = 12, HOUR_STEP = 0.25, PLAY_MS = 10_000;
export const MOMENTS = [[HE.daylight1, 7], [HE.daylight2, NOON], [HE.daylight3, 18.5], [HE.daylight4, 21]];

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (v, from, to) => { const t = clamp((v - from) / (to - from), 0, 1); return t * t * (3 - 2 * t); };

// [hour, sun colour, sun strength, colour of the room's own light, its strength, how much the stage is tinted, tint]
const KEYS = [
  [6, [255, 176, 158], 1.0, [255, 226, 220], 1.05, 0.3, [255, 190, 176]],
  [8, [255, 226, 200], 1.5, [255, 246, 240], 1.4, 0.12, [255, 205, 180]],
  [10, [255, 255, 255], 1.6, [255, 255, 255], 1.6, 0, [255, 205, 180]],
  [15, [255, 255, 255], 1.6, [255, 255, 255], 1.6, 0, [255, 190, 110]],
  [17, [255, 200, 120], 2.3, [255, 238, 214], 1.3, 0.22, [255, 190, 110]],
  [18.5, [255, 150, 74], 2.9, [255, 218, 188], 1.1, 0.42, [255, 160, 90]],
  [19.5, [190, 205, 255], 0.22, [255, 255, 255], 0.3, 0, [255, 160, 90]],
  [22, [190, 205, 255], 0.22, [255, 255, 255], 0.3, 0, [255, 160, 90]],
];

export const clampHour = (hour) => clamp(Math.round(hour / HOUR_STEP) * HOUR_STEP, DAY_START, DAY_END);
export const isNight = (hour) => nightAt(hour) >= 0.5;
export const nightAt = (hour) => smooth(hour, 18.5, 19.5);
/** How many of `count` candles burn: they light one after another once it is dark. Each value is 0..1. */
export const candleAt = (hour, i, count) => smooth(hour, 19 + (i / count) * 1.5, 19.3 + (i / count) * 1.5);

/** Direction to the sun as a unit vector: morning on the right, evening on the left (as the slider runs), +z is in front of the closet. */
export function sunDirection(hour) {
  const s = clamp((hour - NOON) / 7.5, -1, 1) * (Math.PI / 2);
  const height = Math.max(0.14, Math.atan2(4, 5) * Math.cos(s)), side = (s / (Math.PI / 2)) * 1.15;
  const sun = [-Math.sin(side) * Math.cos(height), Math.sin(height), Math.cos(side) * Math.cos(height)];
  // After dark the faint light returns to the centre, so that all open doors look the same.
  const back = smooth(hour, 19.25, 20.25), noon = [0, 4 / Math.hypot(4, 5), 5 / Math.hypot(4, 5)];
  const mixed = sun.map((v, i) => lerp(v, noon[i], back)), size = Math.hypot(...mixed);
  return mixed.map((v) => v / size);
}

/** Everything the 3D view needs for an hour. Colours are [r, g, b] 0..255. */
export function lightAt(hour) {
  const h = clamp(hour, DAY_START, DAY_END);
  const i = Math.max(0, KEYS.findLastIndex((k) => k[0] <= h)), a = KEYS[i], b = KEYS[Math.min(i + 1, KEYS.length - 1)];
  const t = a === b ? 0 : (h - a[0]) / (b[0] - a[0]);
  const mix = (k) => (Array.isArray(a[k]) ? a[k].map((v, c) => lerp(v, b[k][c], t)) : lerp(a[k], b[k], t));
  const night = nightAt(h);
  return { direction: sunDirection(h), sunColor: mix(1), sun: mix(2), roomColor: mix(3), room: mix(4), tint: mix(5), tintColor: mix(6), night,
           shadow: 0.85 * smooth(Math.abs(h - NOON), 0, 3) * (1 - night) };
}

/** Where the sun and the moon float on their arc above the closet: -1 (right) .. 1 (left), or null when not up. */
export const sunArc = (hour) => (hour < 19.25 ? clamp((hour - NOON) / 7.25, -1, 1) : null);
export const moonArc = (hour) => (hour >= 19 ? -1 + ((hour - 19) / 3) * 1.1 : null);

export function hourName(hour) {
  if (hour < 8) return HE.daylight5;
  if (hour < 11.5) return HE.daylight1;
  if (hour < 13) return HE.daylight2;
  if (hour < 17) return HE.daylight6;
  if (hour < 18.5) return HE.daylight7;
  if (hour < 19.5) return HE.daylight3;
  return HE.daylight8;
}
export const clock = (hour) => `${String(Math.floor(hour)).padStart(2, "0")}:${String(Math.round((hour % 1) * 60)).padStart(2, "0")}`;
export const hourLabel = (hour) => `${clock(hour)}, ${hourName(hour)}`;
/** The hour after `ms` of the automatic day. */
export const playHour = (ms) => lerp(DAY_START, DAY_END, clamp(ms / PLAY_MS, 0, 1));
