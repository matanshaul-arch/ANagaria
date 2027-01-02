// "Which wardrobe are you?" (task 32): from the first question to a ready design in the designer.
const { test, expect, axeViolations } = require("./fixtures");
const path = require("path");
const source = ["strings.he.js", "quiz-data.js"].map((file) => require("fs").readFileSync(path.join(__dirname, "../../frontend/js", file), "utf8")
  .replace(/^import .*$/gm, "").replace(/export /g, "")).join("\n");
const { QUESTIONS, RESULTS } = new Function(`${source}; return { QUESTIONS, RESULTS };`)();

async function answer(page, key) {
  await page.goto("/quiz.html");
  await page.getByRole("button", { name: "מתחילים" }).click();
  for (const { q, answers } of QUESTIONS) {
    await expect(page.getByRole("heading", { level: 2, name: q })).toBeFocused();
    await page.getByRole("button", { name: answers.find(([, k]) => k === key)[0], exact: true }).click();
  }
  await expect(page.locator("[data-result]")).toHaveAttribute("data-result", key);
}

for (const key of ["minimal", "shoes", "hang", "later"]) {
  test(`החידון: ${key} נפתח במעצב כארון תקין`, async ({ page }) => {
    await answer(page, key);
    await page.getByRole("button", { name: "לפתוח במעצב" }).click();
    await page.waitForURL(/designer\.html\?id=/);
    await page.locator("#panel h1").waitFor();
    await expect(page.locator("#issues")).toBeEmpty();
    await expect(page.getByLabel("רוחב", { exact: true })).toHaveValue(String(RESULTS[key].design.width / 10));
  });
}

test("החידון: מקלדת, חזרה אחורה, קסם כבוי ונגישות בטלפון כהה", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ colorScheme: "dark" });
  const writes = [];
  page.on("request", (r) => { if (r.url().includes("/configurations")) writes.push(r.url()); });
  await page.goto("/quiz.html");
  await page.getByRole("button", { name: "מתחילים" }).press("Enter");
  expect(await axeViolations(page)).toEqual([]);
  await page.screenshot({ path: "test-results/quiz-question.png" });
  await page.locator("[data-n='0']").press("Enter");
  await page.getByRole("button", { name: "לשאלה הקודמת" }).press("Enter");
  await expect(page.locator("[data-n='0']")).toHaveAttribute("aria-pressed", "true");
  for (let i = 0; i < 5; i++) await page.locator("[data-n='0']").press("Enter");
  await expect(page.locator(".reveal")).toBeVisible();
  expect(await axeViolations(page)).toEqual([]);
  await page.screenshot({ path: "test-results/quiz-result.png" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.getByLabel("אפקט קסם").uncheck();
  await expect(page.locator(".reveal")).toHaveCount(0);
  expect(writes).toEqual([]);  // nothing is created until the visitor asks for the designer
});

test("מדף הבית מגיעים לחידון", async ({ page }) => {
  await page.goto("/index.html");
  await page.getByRole("link", { name: "איזה ארון אתם?" }).click();
  await expect(page).toHaveURL(/quiz\.html/);
});

test("החידון: לחיצה כפולה לא מדלגת, וכשל באמצע לא יוצר עיצוב כפול", async ({ page }) => {
  await page.goto("/quiz.html");
  await page.getByRole("button", { name: "מתחילים" }).click();
  await page.locator("[data-n='0']").dblclick();
  await expect(page.getByRole("heading", { level: 2 })).toHaveText(QUESTIONS[1].q);
  for (let i = 1; i < 5; i++) await page.locator("[data-n='0']").click();

  let created = 0, fail = true;
  page.on("request", (r) => { if (r.method() === "POST" && r.url().endsWith("/configurations")) created++; });
  await page.route("**/api/v1/configurations/*", (route) => {
    if (route.request().method() === "PATCH" && fail) { fail = false; return route.abort(); }
    return route.fallback();
  });
  const button = page.getByRole("button", { name: "לפתוח במעצב" });
  await button.click();
  await expect(button).toBeEnabled();
  await expect(button).toBeFocused();
  await button.click();
  await page.waitForURL(/designer\.html\?id=/);
  expect(created).toBe(1);
});
