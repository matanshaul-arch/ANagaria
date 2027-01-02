// Task 12: on a phone, the wardrobe first, and the settings and Noa as bottom sheets.
const { test, expect, axeViolations } = require("./fixtures");

const open = async (page) => {
  await page.goto("/designer.html?category=wardrobe");
  await expect(page.locator(".stage canvas")).toBeVisible();
};

test("טלפון 375: ההגדרות ונועה נפתחות כמגירה תחתונה ונסגרות ב-Escape", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page);
  const panel = page.locator("#designer-panel"), chat = page.locator("#chat");
  await expect(panel).toBeHidden();
  await expect(chat).toBeHidden();
  const toggle = page.getByRole("button", { name: "הגדרות הארון" });
  await toggle.click();
  await expect(panel).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(toggle).toBeFocused();
  await page.locator("#mobile-chat-toggle").click();
  await expect(chat).toBeVisible();
  await expect(panel).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  expect(await axeViolations(page)).toEqual([]);
});

test("מסך רחב: הפאנל ונועה לצד הארון, בלי כפתורי טלפון", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  await expect(page.locator("#designer-panel")).toBeVisible();
  await expect(page.locator("#chat")).toBeVisible();
  await expect(page.locator(".mobile-actions")).toBeHidden();
});

test("אזורי הלחיצה בטלפון בגובה 44px לפחות", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/designer.html?category=wardrobe");
  await page.locator("#panel h1").waitFor({ state: "attached" });
  const small = () => page.evaluate(() => [...document.querySelectorAll("button, a[href], select, summary, input[type=range], input[type=checkbox], input[type=radio]")]
    .filter((el) => el.checkVisibility({ visibilityProperty: true }))
    .map((el) => ({ el, r: (el.closest("label") || el).getBoundingClientRect() }))
    .filter(({ r }) => r.width > 1 && (r.height < 43.5 || r.width < 43.5))
    .map(({ el, r }) => `${el.tagName} ${el.id} ${el.textContent.trim().slice(0, 20)} ${Math.round(r.width)}x${Math.round(r.height)}`));
  await expect.poll(small).toEqual([]);
  await page.locator("#mobile-panel-toggle").click();
  await expect.poll(small).toEqual([]);
  await page.locator("#mobile-panel-close").click();
  await page.locator("#mobile-chat-toggle").click();
  await expect.poll(small).toEqual([]);
});
