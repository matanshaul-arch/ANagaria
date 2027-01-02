// Comparing two alternatives before applying one (task 8).
const { test, expect, axeViolations } = require("./fixtures");

const trigger = (page) => page.getByRole("button", { name: "השוואת דלתות" });
const dialog = (page) => page.getByRole("dialog", { name: "השוואת עיצובים" });
const pick = (page, label) => dialog(page).getByRole("button", { name: `בחירת חלופה: ${label}` });

async function openDesigner(page) {
  const patches = [];
  page.on("request", (r) => { if (r.method() === "PATCH") patches.push(r.postDataJSON()); });
  await page.goto("/designer.html?category=wardrobe");
  await page.locator("#panel h1").waitFor();
  return patches;
}

test("ההשוואה לא משנה את העיצוב, ורק הבחירה מחילה חלופה אחת", async ({ page }) => {
  const patches = await openDesigner(page);
  await trigger(page).dblclick();  // one dialog, opened at its top
  await expect(dialog(page).locator(".compare-card")).toHaveCount(2);
  await expect(dialog(page).getByRole("heading", { name: "השוואת עיצובים" })).toBeInViewport({ ratio: 1 });
  await expect(dialog(page).locator(".compare-card .price")).toHaveText([/₪/, /₪/]);
  await dialog(page).getByRole("button", { name: "ביטול" }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect(patches).toEqual([]);

  await trigger(page).click();
  await pick(page, "ללא דלתות").click();
  await expect(page.locator(".toast")).toContainText("החלופה שנבחרה הוחלה");
  expect(patches).toHaveLength(1);
  expect(patches[0]).toMatchObject({ op: "set_appearance", args: { doors: "none" } });
});

test("מקלדת: פתיחה, סגירה ב-Escape והמיקוד חוזר לכפתור", async ({ page }) => {
  await openDesigner(page);
  await trigger(page).focus();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger(page)).toBeFocused();
});

test("השוואה של נועה: התשובה כבר מוצגת כשהחלון נפתח", async ({ page }) => {
  await openDesigner(page);
  await page.route("**/agent/chat", async (route) => {
    const { config_id } = route.request().postDataJSON();
    const headers = route.request().headers(), base = route.request().url().replace("/agent/chat", `/configurations/${config_id}`);
    const pass = { "x-guest-token": headers["x-guest-token"] ?? "", "content-type": "application/json" };
    const config = await (await page.request.get(base, { headers: pass })).json();
    const comparison = await (await page.request.post(`${base}/compare`, { headers: pass, data: { alternatives: [
      { label: "אגוז", op: "set_appearance", args: { material: "walnut" } },
      { label: "לבן", op: "set_appearance", args: { material: "white" } }] } })).json();
    await route.fulfill({ json: { conversation_id: "t", reply: "הנה שתי אפשרויות.", changed: false, comparison, config } });
  });
  await page.locator("#chat-in").fill("תשווי אגוז ולבן");
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible();
  await expect(page.locator(".msg.noa").last()).toHaveText("הנה שתי אפשרויות.");
  const wood = await dialog(page).locator(".compare-image").evaluateAll((els) => els.map((el) => getComputedStyle(el).borderTopColor));
  expect(wood[0]).not.toBe(wood[1]);  // the pictures show the material being compared
  await pick(page, "אגוז").click();
  await expect(page.locator(".toast")).toContainText("החלופה שנבחרה הוחלה");
});

test("השוואה שמגיעה באיחור מחכה לסגירת חלון פתוח אחר", async ({ page }) => {
  await openDesigner(page);
  let release;
  const held = new Promise((r) => { release = r; });
  await page.route("**/compare", async (route) => { await held; await route.continue(); });
  await trigger(page).click();
  await page.locator('[data-act="save"]').click();
  const signIn = page.getByRole("dialog", { name: "הרשמה ושמירה" });
  await expect(signIn).toBeVisible();
  const answered = page.waitForResponse("**/compare");
  release();
  await answered;
  await page.waitForTimeout(500);
  await expect(dialog(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeVisible();
});

test("עיצוב שנשלח לנגר: אין כפתור השוואה", async ({ page }) => {
  await page.route("**/api/v1/configurations", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), locked: true } });
  });
  await openDesigner(page);
  await expect(page.locator("[data-compare]")).toBeHidden();
});

test("axe: חלון ההשוואה, במצב רגיל ובמצב כהה", async ({ page }) => {
  await openDesigner(page);
  await trigger(page).click();
  await expect(dialog(page)).toBeVisible();
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/compare-${colorScheme}.png` });
    expect(await axeViolations(page, { exclude: ["canvas"] }), colorScheme).toEqual([]);
  }
});
