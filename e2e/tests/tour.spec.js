// Guided tour of the designer: opens once on a first visit, walks all 9 steps by keyboard, passes axe, and can be reopened.
const { test, expect, axeViolations } = require("./fixtures");

const URL = "/designer.html?category=wardrobe";
const dialog = (page) => page.getByRole("dialog");

test.describe("מבקר חדש", () => {
  test.use({ freshTour: true });

  test("נפתח אוטומטית, עובר 9 צעדים בנגישות, ולא חוזר אחרי הסיום", async ({ page }) => {
    await page.goto(URL);
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByRole("heading")).toHaveText("ברוכים הבאים לנגריה");
    await expect(dialog(page).getByRole("button", { name: "הבא" })).toBeFocused();
    expect(await axeViolations(page)).toEqual([]);

    for (let i = 2; i <= 9; i++) {
      await page.keyboard.press("Enter");                       // "הבא" keeps focus, so Enter walks the tour
      await expect(dialog(page)).toContainText(`צעד ${i} מתוך 9`);
      if (i === 2 || i === 5 || i === 7) expect(await axeViolations(page)).toEqual([]);
    }
    await expect(dialog(page).getByRole("button", { name: "סיום" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toHaveCount(0);

    await page.reload();
    await page.locator("#panel h1").waitFor({ state: "attached" })  /* a closed sheet on a phone */;
    await expect(dialog(page)).toHaveCount(0);
  });

  test("Escape מסיים וגם מונע פתיחה חוזרת", async ({ page }) => {
    await page.goto(URL);
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await page.reload();
    await page.locator("#panel h1").waitFor({ state: "attached" })  /* a closed sheet on a phone */;
    await expect(dialog(page)).toHaveCount(0);
  });
});

test("חוזרים לסיור מהכפתור, והפוקוס נשאר בכרטיס ומוחזר בסגירה", async ({ page }) => {
  await page.goto(URL);
  await page.locator("#panel h1").waitFor({ state: "attached" })  /* a closed sheet on a phone */;
  await expect(dialog(page)).toHaveCount(0);

  const btn = page.getByRole("button", { name: "סיור מודרך" });
  await btn.click();
  await expect(dialog(page)).toBeVisible();
  for (let i = 0; i < 12; i++) await page.keyboard.press("Tab");       // never leaves the card
  expect(await page.evaluate(() => !!document.activeElement.closest(".tour-card"))).toBe(true);

  await expect(dialog(page).getByRole("button", { name: "הקודם" })).toBeDisabled();   // first step: nowhere to go back
  await dialog(page).getByRole("button", { name: "הבא" }).click();
  await expect(dialog(page)).toContainText("שלב 1: מידות");
  const box = await page.locator(".tour-spot").boundingBox();
  const target = await page.locator('#stepper [data-step="1"]').boundingBox();
  expect(Math.abs(box.x - (target.x - 6))).toBeLessThan(3);          // the spotlight sits on the stepper button

  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(btn).toBeFocused();
});

test("לחיצה על הרקע לא משחררת את הפוקוס לדף, ו-Escape עדיין סוגר", async ({ page }) => {
  await page.goto(URL);
  await page.locator("#panel h1").waitFor({ state: "attached" })  /* a closed sheet on a phone */;
  await page.getByRole("button", { name: "סיור מודרך" }).click();
  await page.mouse.click(5, 5);
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => !!document.activeElement.closest(".tour-card"))).toBe(true);
  await page.mouse.click(5, 5);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator(".d-main")).not.toHaveAttribute("inert");
});

test("מסך צר: הכרטיס נשאר בתוך החלון", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto(URL);
  await page.locator("#panel h1").waitFor({ state: "attached" })  /* a closed sheet on a phone */;
  await page.getByRole("button", { name: "סיור מודרך" }).click();
  for (let i = 0; i < 6; i++) {
    const r = await page.locator(".tour-card").boundingBox();
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.x + r.width).toBeLessThanOrEqual(360);
    expect(r.y).toBeGreaterThanOrEqual(0);
    expect(r.y + r.height).toBeLessThanOrEqual(640);
    await dialog(page).getByRole("button", { name: "הבא" }).click();
  }
});
