// Designing together (task 29): two browsers on one design.
const { test, expect, axeViolations, API } = require("./fixtures");

async function openPartner(browser, url) {
  const context = await browser.newContext({ locale: "he-IL" });
  await context.addInitScript(() => localStorage.setItem("tour", "seen"));
  await context.route("**/js/env.js", (route) => route.fulfill({
    contentType: "application/javascript", body: `window.APP_CONFIG = { apiUrl: "${API}" };` }));
  const page = await context.newPage();
  await page.goto(url);
  await page.locator("#panel h1").waitFor();
  return page;
}

test("מעצבים ביחד: שינוי ובחירת תא מופיעים אצל השני, וסגירת ההזמנה מנתקת", async ({ page, browser }) => {
  await page.goto("/designer.html?category=wardrobe");
  await page.locator("#panel h1").waitFor();
  await page.getByRole("button", { name: "מעצבים ביחד", exact: true }).click();
  const url = await page.getByLabel("קישור הזמנה").inputValue();
  expect(url).toContain("#together=");
  expect(await axeViolations(page)).toEqual([]);
  await page.getByRole("button", { name: "המשך בעיצוב" }).click();

  const partner = await openPartner(browser, url);
  expect(partner.url()).not.toContain("together=");
  await expect(partner.getByRole("button", { name: "שמירה", exact: true })).toHaveCount(0);
  await expect(partner.getByRole("button", { name: "שיתוף", exact: true })).toHaveCount(0);
  await expect(partner.locator("#chat")).toBeHidden();
  await expect(partner.locator("#together-bar [data-end]")).toBeHidden();
  await expect(partner.locator("#together-bar")).toContainText("בעל/ת העיצוב");
  await expect(page.locator("#together-bar")).toContainText("שותף/ה");

  // The partner picks cell 2; the owner is told which one.
  await partner.locator('[data-act="next"]').click();
  await partner.locator('[data-act="cell"][data-cell="1"]').click();
  await expect(page.locator("#together-bar")).toContainText("תא 2");

  // A change by one shows up for the other.
  await page.locator('[data-act="next"]').click();
  await page.locator('[data-act="cell"][data-cell="0"]').click();
  const before = await partner.locator("#describe-body").textContent();
  await page.locator('[data-act="count"][data-field="shelves"][data-delta="1"]').click();
  await expect(partner.locator("#describe-body")).not.toHaveText(before);
  expect(await axeViolations(partner)).toEqual([]);
  await page.screenshot({ path: "test-results/together-owner.png" });
  await partner.screenshot({ path: "test-results/together-partner.png" });

  await page.getByRole("button", { name: "סגירת ההזמנה" }).click();
  await expect(partner.locator("#together-bar")).toContainText("אפשר לצפות, לא לשנות");
  await expect(partner.locator(".panel")).toHaveAttribute("inert", "");
  await partner.context().close();
});

test("שינוי שנלחץ לפני שעדכון של השותף הוצג לא דורס אותו", async ({ page, browser }) => {
  await page.goto("/designer.html?category=wardrobe&step=2");
  await page.locator("#panel h1").waitFor();
  await page.getByRole("button", { name: "מעצבים ביחד", exact: true }).click();
  const url = await page.getByLabel("קישור הזמנה").inputValue();
  await page.getByRole("button", { name: "המשך בעיצוב" }).click();
  await page.locator('[data-act="cell"][data-cell="0"]').click();
  const partner = await openPartner(browser, url.replace("?id=", "?step=2&id="));
  await expect(page.locator("#together-bar")).toContainText("שותף/ה");

  // Hold the owner's refresh, so the click lands between the partner's change and its arrival on screen.
  let release, asked;
  const held = new Promise((r) => { release = r; });
  const refresh = new Promise((r) => { asked = r; });
  await page.route(/\/api\/v1\/configurations\/[^/]+$/, async (route) => {
    if (route.request().method() === "GET") { asked(); await held; }
    await route.fallback();
  });
  await partner.locator('[data-act="cell"][data-cell="0"]').click();
  await partner.locator('[data-act="count"][data-field="shelves"][data-delta="1"]').click();
  await refresh;
  const patches = [];
  page.on("request", (r) => { if (r.method() === "PATCH") patches.push(r.url()); });
  await page.locator('[data-act="count"][data-field="drawers"][data-delta="1"]').click();
  release();
  await expect(page.getByText("העיצוב השתנה בינתיים, נסו שוב")).toBeVisible();
  expect(patches).toEqual([]);
  await expect(page.locator("#describe-body")).toHaveText(await partner.locator("#describe-body").textContent());
  await partner.context().close();
});

test("מידה שהוקלדה חלקית לא דורסת שינוי של השותף", async ({ page, browser }) => {
  await page.goto("/designer.html?category=wardrobe");
  await page.locator("#panel h1").waitFor();
  await page.getByRole("button", { name: "מעצבים ביחד", exact: true }).click();
  const url = await page.getByLabel("קישור הזמנה").inputValue();
  await page.getByRole("button", { name: "המשך בעיצוב" }).click();
  const partner = await openPartner(browser, url);
  await expect(page.locator("#together-bar")).toContainText("שותף/ה");

  const width = (p) => p.locator('[data-dim="width"]').first();
  await width(page).click();
  await width(page).fill("");
  await width(page).pressSequentially("201");  // typed, not committed
  await width(partner).fill("230");
  await width(partner).press("Tab");
  await expect(width(page)).toHaveValue("230");
  await page.waitForTimeout(1500);
  await expect(width(partner)).toHaveValue("230");
  await expect(page.getByText("העיצוב השתנה בינתיים, הקלידו שוב")).toBeVisible();
  await partner.context().close();
});

test("שותף בטלפון: הארון והפאנל בתוך רוחב המסך", async ({ page, browser }) => {
  await page.goto("/designer.html?category=wardrobe");
  await page.locator("#panel h1").waitFor();
  await page.getByRole("button", { name: "מעצבים ביחד", exact: true }).click();
  const url = await page.getByLabel("קישור הזמנה").inputValue();
  const partner = await openPartner(browser, url.replace("?id=", "?step=2&id="));
  await partner.setViewportSize({ width: 375, height: 812 });

  await expect.poll(() => partner.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);  // after the 3D resizes
  await partner.getByRole("button", { name: "הגדרות הארון" }).click();
  await expect(partner.getByRole("button", { name: "נועה" })).toBeHidden();  // a partner has no Noa
  for (const sel of [".stage canvas", ".panel", "#together-bar"]) {
    const box = await partner.locator(sel).boundingBox();
    expect(box.x, sel).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, sel).toBeLessThanOrEqual(375);
  }
  expect(await axeViolations(partner)).toEqual([]);
  await partner.screenshot({ path: "test-results/phone-partner.png" });
  await partner.locator('[data-act="cell"][data-cell="1"]').click();
  await partner.screenshot({ path: "test-results/phone-partner-full.png", fullPage: true });
  await partner.context().close();
});
