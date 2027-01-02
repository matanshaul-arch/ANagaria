// The "more tools" menu that groups the designer's toolbar, and what the merged modes need on a phone.
const { test, expect, axeViolations, openTools } = require("./fixtures");

const open = async (page, category = "wardrobe") => {
  await page.goto(`/designer.html?category=${category}`);
  await page.locator("#panel h1").waitFor({ state: "attached" })  /* a closed sheet on a phone */;
};

test("מקלדת: התפריט נפתח, Escape סוגר ומחזיר את המיקוד", async ({ page }) => {
  await open(page);
  const more = page.getByRole("button", { name: "עוד כלים" });
  await expect(page.locator("#more-panel")).toBeHidden();
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => Boolean(document.activeElement.closest(".tools, #more-panel")))).toBe(true);
  await page.locator("#clothes-btn").focus();
  await page.keyboard.press("Escape");
  await expect(page.locator("#more-panel")).toBeHidden();
  await expect(more).toBeFocused();
});

for (const colorScheme of ["light", "dark"]) {
  test(`ברוחב 375 כל הכלים בהישג, בלי גלילה לצדדים (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.setViewportSize({ width: 375, height: 812 });
    await open(page);
    await openTools(page);
    for (const id of ["fit", "clothes", "photo", "sound", "spark", "time", "reach", "hands"]) {
      const button = page.locator(`#${id}-btn`);
      await button.scrollIntoViewIfNeeded();
      await expect(button).toBeInViewport();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    expect(await axeViolations(page)).toEqual([]);
  });
}

test("בטלפון, כניסה לחדר הארונות תופסת את כל המסך", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page, "walkin");
  await page.locator("#walk-btn").click();
  await expect.poll(async () => (await page.locator(".stage").boundingBox()).height).toBe(812);
});
