// "Which wardrobe are you?" (task 32): the questions, the four characters and the scoring. No DOM here.

// Each answer counts for one character. The order differs per question, so position gives nothing away.
import { HE } from "./strings.he.js";
export const QUESTIONS = [
  { q: HE.quizData1, answers: [
    [HE.quizData2, "minimal"], [HE.quizData3, "later"], [HE.quizData4, "shoes"], [HE.quizData5, "hang"]] },
  { q: HE.quizData6, answers: [
    [HE.quizData7, "shoes"], [HE.quizData8, "minimal"], [HE.quizData9, "later"], [HE.quizData10, "hang"]] },
  { q: HE.quizData11, answers: [
    [HE.quizData12, "hang"], [HE.quizData13, "later"], [HE.quizData14, "minimal"], [HE.quizData15, "shoes"]] },
  { q: HE.quizData16, answers: [
    [HE.quizData17, "minimal"], [HE.quizData18, "later"], [HE.quizData19, "shoes"], [HE.quizData20, "hang"]] },
  { q: HE.quizData21, answers: [
    [HE.quizData22, "later"], [HE.quizData23, "hang"], [HE.quizData24, "shoes"], [HE.quizData25, "minimal"]] },
];

// `design` is applied with the same operations the designer uses.
export const RESULTS = {
  minimal: { name: HE.quizData26, line: HE.quizData27,
    design: { width: 1200, template: "hang", material: "white", doors: "hinged", handle: "push", mirror: false } },
  shoes: { name: HE.quizData28, line: HE.quizData29,
    design: { width: 2400, template: "shelves", material: "walnut", doors: "hinged", handle: "bar", mirror: false } },
  hang: { name: HE.quizData30, line: HE.quizData31,
    design: { width: 3000, template: "hang", material: "oak", doors: "sliding", handle: "bar", mirror: true } },
  later: { name: HE.quizData32, line: HE.quizData33,
    design: { width: 2400, template: "drawers", material: "ash", doors: "hinged", handle: "knob", mirror: false } },
};

/** The most chosen character; a tie goes to the one chosen last, so the same answers always agree. */
export function score(picks) {
  const count = (k) => picks.filter((p) => p === k).length;
  return picks.reduce((best, k) => (count(k) >= count(best) ? k : best));
}
